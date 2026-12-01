<!-- Step tab (StepPanel.dc.html, States.dc.html "Step failed"): the form from step.panel_state, Run, result,
     reason, warning and the step's action buttons. Re-fetches panel_state when a value changes (steps.setValue). -->
<script lang="ts">
  import { clock } from '../../state/clock.svelte';
  import { steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import Icon from '../Icon.svelte';
  import ParamField from './ParamField.svelte';

  const name = $derived(steps.sel);
  const schema = $derived(steps.schema(name));
  const panel = $derived(steps.panels[name]);
  const vals = $derived(steps.values[name] ?? {});
  const st = $derived(steps.status(name));
  const run = $derived(steps.runs[name]);
  const job = $derived(steps.job);
  const busy = $derived(steps.busy);
  const mine = $derived(busy && job.step === name && job.phase !== 'restoring');
  const reason = $derived(steps.reason(name));
  const group = $derived(schema && schema.order >= 1000 ? 'Analysis' : 'Processing');
  const shown = $derived(schema && panel ? schema.params.filter((p) => panel.params[p.name]) : []);
  const anyVisible = $derived(shown.some((p) => panel?.params[p.name]?.visible));
  const errLine = $derived(run?.st === 'failed' && run.error ? `${run.error.type}: ${run.error.message.split('\n')[0]}` : '');
  const canRun = $derived(steps.canRun(name));
</script>

{#if !schema}
  <p class="pad muted">No step selected.</p>
{:else}
  <div class="pad">
    {#if reason && st === 'unavailable'}
      <p class="notice">
        <Icon name="info" size={16} style="color:var(--sc-muted)" />
        <span>{reason}</span>
      </p>
    {/if}

    <section class="panel" aria-label="{schema.label} step">
      <div class="title">
        <h3>{schema.label}</h3>
        <span class="cap">{group}</span>
      </div>

      {#if busy}
        <div class="locked">
          <Icon name="lock" size={14} />
          {mine || !job.step ? 'Locked while running.' : `Locked while ${steps.label(job.step)} runs.`}
        </div>
      {/if}

      {#if !panel}
        <p class="muted">Loading…</p>
      {:else}
        <div class="fields">
          {#each shown as p (p.name)}
            <ParamField
              step={name}
              {p}
              ps={panel.params[p.name]}
              value={vals[p.name]}
              locked={busy || ui.viewOnly}
              onchange={(v) => steps.setValue(name, p.name, v)}
            />
          {/each}
          {#if !anyVisible}
            <p class="muted">No parameters to set.</p>
          {/if}
        </div>

        <div class="runarea">
          <div class="runrow">
            {#if mine}
              <button type="button" class="btn running" disabled>
                <Icon name="loader-circle" size={16} spin />
                {job.phase === 'cancelling' ? 'Cancelling…' : 'Running'}
                {#if job.phase !== 'cancelling'}<span class="time">{clock.since(job.startedAt)} s</span>{/if}
              </button>
            {:else if run?.st === 'failed'}
              <button type="button" class="btn failed" disabled={!canRun} onclick={() => steps.run(name)}>
                <Icon name="x" size={16} style="color:var(--sc-danger)" />
                Failed. Run again
              </button>
            {:else}
              <button type="button" class="btn" data-sc="btn-primary" disabled={!canRun} onclick={() => steps.run(name)}>
                {schema.run_label || 'Run'}
              </button>
            {/if}
            {#if !mine && st === 'ok'}
              <span class="result ok"><Icon name="check" size={14} />Last run succeeded</span>
            {:else if !mine && st === 'cancelled'}
              <span class="result">Cancelled. Data unchanged.</span>
            {/if}
          </div>

          {#if errLine}
            <p class="err" role="alert">{errLine}</p>
            {#if run?.error?.traceback}
              <details class="tb">
                <summary>Details</summary>
                <pre>{run.error.traceback}</pre>
              </details>
            {/if}
          {/if}

          {#if reason && st !== 'unavailable' && !busy}
            <p class="cap">{reason}</p>
          {/if}
          {#if panel.warning}
            <p class="warn">
              <Icon name="triangle-alert" size={14} style="color:var(--sc-warn);margin-top:1px" />
              <span>Warning: {panel.warning}</span>
            </p>
          {/if}
          {#if panel.error}
            <p class="err" role="alert">{panel.error}</p>
          {/if}

          {#if schema.actions.length}
            <div class="actions">
              {#each schema.actions as a (a.name)}
                {@const ast = panel.actions[a.name]}
                <button
                  type="button"
                  class="btn"
                  data-sc={a.style === 'danger' ? 'btn-danger' : 'btn-secondary'}
                  disabled
                  title={ast?.tooltip || a.tooltip || a.help || 'Not available yet'}
                >
                  {a.label}
                </button>
              {/each}
            </div>
          {/if}

          {#if panel.tool}
            <p class="tool mono">{panel.tool}</p>
          {/if}
        </div>
      {/if}
    </section>
  </div>
{/if}

<style>
  .pad {
    padding: var(--sc-s-3);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .muted {
    color: var(--sc-muted);
  }
  .notice {
    align-items: center;
  }
  .panel {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-4);
  }
  .title {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-2);
    flex-wrap: wrap;
  }
  h3 {
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    letter-spacing: var(--sc-tracking-tight);
  }
  .locked {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    background: var(--sc-surface-sunk);
    border-radius: var(--sc-r-md);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
  }
  .fields {
    display: flex;
    flex-direction: column;
    gap: var(--sc-field-gap);
  }
  .runarea {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding-top: var(--sc-s-1);
    border-top: 1px solid var(--sc-line-soft);
  }
  .runrow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    flex-wrap: wrap;
    padding-top: var(--sc-s-2);
  }
  .btn.running {
    gap: var(--sc-s-2);
    background: var(--sc-run-soft);
    border-color: var(--sc-run-line);
    color: var(--sc-run-ink);
    cursor: progress;
  }
  .btn.running :global(svg) {
    color: var(--sc-run);
  }
  .time {
    font-weight: var(--sc-fw-medium);
  }
  .btn.failed {
    gap: var(--sc-s-2);
    background: var(--sc-danger-soft);
    color: var(--sc-danger-ink);
  }
  .btn.failed:disabled {
    background: var(--sc-surface-sunk);
    color: var(--sc-faint);
  }
  .result {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .result.ok {
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ok-ink);
  }
  .err {
    padding: var(--sc-s-2) var(--sc-s-3);
    background: var(--sc-danger-soft);
    border-radius: var(--sc-r-md);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    line-height: 1.55;
    color: var(--sc-danger-ink);
    overflow-wrap: anywhere;
  }
  .tb summary {
    cursor: pointer;
    font-size: var(--sc-fs-sm);
    color: var(--sc-link);
  }
  .tb pre {
    margin: var(--sc-s-1) 0 0;
    max-height: 240px;
    overflow: auto;
    padding: var(--sc-s-2) var(--sc-s-3);
    background: var(--sc-surface-sunk);
    border-radius: var(--sc-r-md);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-code);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .warn {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    border-radius: var(--sc-r-md);
    background: var(--sc-warn-soft);
    color: var(--sc-warn-ink);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
  }
  .actions {
    display: flex;
    gap: var(--sc-s-2);
    flex-wrap: wrap;
  }
  .tool {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    overflow-wrap: anywhere;
  }
</style>
