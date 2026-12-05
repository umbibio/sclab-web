<!-- Step tab (StepPanel.dc.html, States.dc.html "Step failed"): the form from step.panel_state, Run, result,
     reason, warning and the step's action buttons. Re-fetches panel_state when a value changes (steps.setValue).
     A step that can't run here, or needs an install first, shows a muted line under its title (HANDOFF "Steps
     needing an extra package"); a step with a size model shows its memory/time line above Run ("Per-step size check").
     After QC, the size check's notice sits on the QC panel and the next step's ("Size check after QC", SizeNotice).
     Guided Pseudotime: its path (PathControls) instead of the `guide` param, first, then its Start (StartControls) instead
     of the start params; its actions (PseudotimeActions). -->
<script lang="ts">
  import { clock } from '../../state/clock.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { exportWhat, hasHvgMethod, mb, steps } from '../../state/steps.svelte';
  import { packages } from '../../state/packages.svelte';
  import { sizeCheck, SUBSAMPLE_STEP } from '../../state/sizecheck.svelte';
  import { WASM_LIMIT } from '../../sizing';
  import { toasts } from '../../state/toasts.svelte';
  import { ui } from '../../state/ui.svelte';
  import Icon from '../Icon.svelte';
  import GeneField from './GeneField.svelte';
  import NeedsLoad from './NeedsLoad.svelte';
  import ParamField from './ParamField.svelte';
  import PathControls from './PathControls.svelte';
  import PseudotimeActions from './PseudotimeActions.svelte';
  import StartControls from './StartControls.svelte';
  import { GP, pseudotime } from '../../state/pseudotime.svelte';
  import SizeNotice from './SizeNotice.svelte';
  import TableField from './TableField.svelte';

  const name = $derived(steps.sel);
  const schema = $derived(steps.schema(name));
  const panel = $derived(steps.panels[name]);
  const vals = $derived(steps.values[name] ?? {});
  const st = $derived(steps.status(name));
  const run = $derived(steps.runs[name]);
  const job = $derived(steps.job);
  const busy = $derived(steps.busy);
  const mine = $derived(busy && job.step === name && job.phase !== 'restoring');
  const reasons = $derived(steps.reasons(name));
  /** Guided Pseudotime: the path control stands for its `guide` param; Run waits for a path and for drawing to end */
  const gp = $derived(schema?.name === GP);
  /** its params the path and start controls stand for */
  // order_*: headless until the stages panel is designed (the drawn path sets them through the guide)
  const GP_OWN = new Set(['guide', 'start', 'smoothing', 'start_offset', 'flip', 'order_method', 'order_rep', 'order_dims']);
  const gpBlock = $derived(gp ? pseudotime.runBlock(name) : '');
  /** Drop doublets is hidden while a Zarr is in view only (sclab keeps or drops cells only once loaded). */
  const shownActions = $derived((schema?.actions ?? []).filter((a) => steps.actionShown(a.name)));
  /** a Start that needs a closed path on an open one: sclab's reason shows under Start, Run's line points there */
  const blockedLine = $derived(
    gp && pseudotime.drawing?.key === name ? '' : gpBlock || (gp && pseudotime.startOpenWhy(name) ? 'Fix Start above' : reasons.blocked),
  );
  const shown = $derived(schema && panel ? schema.params.filter((p) => panel.params[p.name] && !(gp && GP_OWN.has(p.name))) : []);
  const anyVisible = $derived(shown.some((p) => panel?.params[p.name]?.visible));
  const errLine = $derived(
    run?.st === 'failed' && run.error ? (run.install ? run.error.message : `${run.error.type}: ${run.error.message.split('\n')[0]}`) : '',
  );
  const canRun = $derived(steps.canRun(name));
  const est = $derived(steps.estimate(name));
  const gb = (b: number) => (b / 2 ** 30).toFixed(1);
  const LIMIT_GB = String(Math.round(WASM_LIMIT / 2 ** 30));
  /** Integration: a long estimate shows under the Flavor select (tied to it), not in the run area. */
  const flavorSlow = $derived(schema?.name === 'integration' && est?.seconds != null ? est.seconds : null);
  const flavorHint = $derived(
    flavorSlow == null
      ? ''
      : flavorSlow > 30 * 60
        ? 'Very slow in the browser · over 30 min'
        : `Slow in the browser · about ${Math.max(1, Math.round(flavorSlow / 60))} min`,
  );
  const slow = $derived(est?.seconds != null && flavorSlow == null ? `slow · about ${Math.max(1, Math.round(est.seconds / 60))} min` : '');
  /** "Use harmony": switches the flavor, other values stay. */
  const useHarmony = () => steps.setValue(name, 'flavor', 'harmony');
  /** The size check's slot: the panel of the QC slot that ran and of the next slot in the row. */
  const sizeSlot = $derived.by(() => {
    if (!sizeCheck.qcKey) return false;
    if (name === sizeCheck.qcKey) return true;
    const row = steps.row;
    const at = row.findIndex((i) => i.key === sizeCheck.qcKey);
    return at >= 0 && row[at + 1]?.key === name;
  });
  /** The notice shows there... */
  const sizeHere = $derived(!!sizeCheck.notice && sizeSlot);
  /** ...and after its Keep only HVGs, once the notice is gone, a muted line stands in its place until Preprocess has run
   *  (not while the option is off again, nor on the Preprocess panel, which has the switch). */
  const hvgMark = $derived(
    sizeSlot && schema?.name !== 'preprocess' && steps.keepHvgsOn && sizeCheck.hvgMarked(dataset.summary?.history),
  );
  const memLine = $derived.by(() => {
    if (!est || est.peak_bytes == null) return '';
    if (est.level === 'over') return `Needs about ${gb(est.peak_bytes)} GB · over ${LIMIT_GB} GB limit`;
    // the size check's notice already says it on this panel
    if (est.level === 'warn' && !sizeHere) return `Peak about ${gb(est.peak_bytes)} / ${LIMIT_GB} GB · may run out of memory`;
    return '';
  });
  /** After the size check's Continue anyway: a warning icon by Run on long steps. */
  const runWarn = $derived(sizeCheck.runWarn && steps.isLong(name) && est?.level !== 'warn' ? sizeCheck.runWarn : '');
  const subKey = $derived(steps.items.find((i) => i.step.name === SUBSAMPLE_STEP)?.key ?? '');
  /** "Subsample…": open the Subsample step's panel (its chip joins the row's right). */
  function pickSubsample() {
    if (subKey && !busy && !ui.viewOnly) steps.pick(subKey);
  }
  /** Preprocess's "Keep only HVGs": a note under the switch while on; with no HVG method selected it is disabled and
   *  shown off (the value is kept: selecting a method again shows it as it was), tooltip "Needs an HVG method". */
  function hvgField(p: { name: string }): { note: string | null; tip: string; disabled: boolean; value: unknown } | null {
    if (schema?.name !== 'preprocess' || p.name !== 'subset_hvg') return null;
    if (!hasHvgMethod(vals)) return { note: '', tip: 'Needs an HVG method', disabled: true, value: false };
    return {
      note: vals.subset_hvg === true ? 'Other genes dropped for this session' : '',
      tip: 'Other genes are dropped for this session · DE and gene plots see only kept genes',
      disabled: false,
      value: vals.subset_hvg,
    };
  }
  /** "Change" on the marker line: the Preprocess panel. */
  function pickPreprocess() {
    if (steps.hvgKey) steps.pick(steps.hvgKey);
  }
  const kernel = () => toasts.push('info', 'Kernel connection · see Settings');
  const sizeLine = $derived([memLine, slow].filter(Boolean).join(' · '));
  const offer = $derived(steps.installOffer(name));
  const runLabel = $derived(offer ? 'Install and run' : schema?.run_label || 'Run');
  /** "Needs scrublet + 7 deps · 12.6 MB": the packages the install adds beyond the feature's own (Packages list) */
  const offerLine = $derived.by(() => {
    if (!offer) return '';
    const n = (packages.feature(offer.feature)?.packages.length ?? 1) - 1;
    return `Needs ${offer.label}${n > 0 ? ` + ${n} dep${n === 1 ? '' : 's'}` : ''} · ${mb(offer.bytes)}`;
  });
</script>

{#if !schema}
  <p class="pad muted">No step selected</p>
{:else}
  <div class="pad">
    <section class="panel" aria-label="{steps.label(name)} step">
      <div class="title">
        <h3>{steps.label(name)}</h3>
        {#if reasons.unavailable}
          <p class="cap">{reasons.unavailable}</p>
        {:else if offer}
          <p class="cap">
            {offerLine} ·
            <button type="button" class="link" data-sc="link" onclick={() => ui.openSettings('packages')}>Packages</button>
          </p>
        {/if}
      </div>

      {#if busy}
        <div class="locked">
          <Icon name="lock" size={14} />
          {job.export ? `Locked while exporting ${exportWhat(job.export)}` : mine || !job.step ? 'Locked while running' : `Locked while ${steps.label(job.step)} runs`}
        </div>
      {/if}

      {#if sizeHere}
        <SizeNotice />
      {:else if hvgMark}
        <p class="mark">
          <span>Preprocess · keep only HVGs on</span>
          <button type="button" class="link" data-sc="link" onclick={pickPreprocess}>Change</button>
        </p>
      {/if}

      {#if !panel}
        <p class="muted">Loading…</p>
      {:else}
        {#if gp}<PathControls key={name} /><StartControls key={name} />{/if}
        <div class="fields">
          {#each shown as p (p.name)}
            {@const hvg = hvgField(p)}
            {#if schema.name === 'attach_metadata' && p.name === 'path'}
              <TableField step={name} label={p.label} values={vals} locked={busy || ui.viewOnly} set={(k, v) => steps.setValue(name, k, v)} />
            {:else if schema.name === 'gene_expression' && p.name === 'gene_input'}
              <GeneField step={name} label={p.label} value={vals[p.name]} locked={busy || ui.viewOnly} onchange={(v) => steps.setValue(name, p.name, v)} />
            {:else}
            <ParamField
              step={name}
              {p}
              ps={panel.params[p.name]}
              value={hvg ? hvg.value : vals[p.name]}
              locked={busy || ui.viewOnly}
              onchange={(v) => steps.setValue(name, p.name, v)}
              note={hvg?.note ?? null}
              tip={hvg?.tip ?? ''}
              disabled={hvg?.disabled ?? false}
            />
            {/if}
            {#if p.name === 'flavor' && flavorHint}
              <div class="size warn flavor-hint">
                <Icon name="triangle-alert" size={14} style="color:var(--sc-warn);margin-top:2px" />
                <span>
                  {flavorHint}
                  <span class="links">
                    {#if steps.flavor(name) !== 'harmony'}<button type="button" class="link" data-sc="link" disabled={busy || ui.viewOnly} onclick={useHarmony}>Use harmony</button>{/if}
                    {#if flavorSlow != null && flavorSlow > 30 * 60}<button type="button" class="link" data-sc="link" onclick={kernel}>Use a kernel</button>{/if}
                  </span>
                </span>
              </div>
            {/if}
          {/each}
          {#if !anyVisible}
            <p class="muted">No parameters</p>
          {/if}
        </div>

        <div class="runarea">
          {#if sizeLine && !mine}
            <div class="size" class:warn={est?.level === 'warn'} class:over={est?.level === 'over'}>
              {#if est?.level === 'warn' || est?.level === 'over'}
                <Icon name="triangle-alert" size={14} style="color:var({est.level === 'over' ? '--sc-danger' : '--sc-warn'});margin-top:2px" />
              {/if}
              <span>
                {sizeLine}
                {#if est?.level === 'over'}
                  <span class="links">
                    {#if subKey}<button type="button" class="link" data-sc="link" onclick={pickSubsample}>Subsample…</button>{/if}
                    <button type="button" class="link" data-sc="link" onclick={kernel}>Use a kernel</button>
                  </span>
                {/if}
              </span>
            </div>
          {/if}
          <div class="runrow">
            {#if mine}
              <button type="button" class="btn running" disabled>
                <Icon name="loader-circle" size={16} spin />
                {job.phase === 'cancelling' ? 'Cancelling…' : job.phase === 'installing' ? 'Installing' : 'Running'}
                {#if job.phase !== 'cancelling'}<span class="time">{clock.since(job.startedAt)} s</span>{/if}
              </button>
            {:else if run?.st === 'failed' && !run.restored}
              <button type="button" class="btn failed" disabled={!canRun || !!gpBlock} title={gpBlock || undefined} onclick={() => steps.run(name)}>
                <Icon name="x" size={16} style="color:var(--sc-danger)" />
                {run.install ? 'Retry' : 'Failed · run again'}
              </button>
            {:else}
              <button type="button" class="btn" data-sc="btn-primary" disabled={!canRun || !!gpBlock} title={gpBlock || undefined} onclick={() => steps.run(name)}>
                {#if est?.level === 'warn'}<Icon name="triangle-alert" size={16} />{/if}
                {runLabel}
              </button>
              {#if runWarn}
                <span class="runwarn" role="img" aria-label={runWarn} title={runWarn}><Icon name="triangle-alert" size={16} /></span>
              {/if}
            {/if}
            {#if !mine && st === 'failed' && run?.restored}
              <span class="result">Failed · restored to before {run.restored}</span>
            {/if}
            {#if !mine && st === 'ok'}
              <span class="result ok"><Icon name="check" size={14} />Last run succeeded</span>
            {:else if !mine && st === 'cancelled'}
              <span class="result">{run?.restored ? `Cancelled · restored to before ${run.restored}` : 'Cancelled · data unchanged'}</span>
            {/if}
          </div>

          {#if errLine && !mine && run?.st === 'failed' && run.restored}
            <p class="err-muted">
              {errLine}
              <button type="button" class="linkbtn" onclick={() => ui.openLog('errors')}>Open log</button>
            </p>
          {:else if errLine}
            <p class="err" role="alert">{errLine}</p>
            {#if run?.error?.traceback && !run.install}
              <details class="tb">
                <summary>Details</summary>
                <pre>{run.error.traceback}</pre>
              </details>
            {/if}
          {/if}

          {#if blockedLine && !reasons.unavailable && !busy}
            <p class="cap"><NeedsLoad message={blockedLine} /></p>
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

          {#if shownActions.length}
            <div class="actions">
              {#each shownActions as a (a.name)}
                {@const ast = panel.actions[a.name]}
                <button
                  type="button"
                  class="btn"
                  data-sc={a.style === 'danger' ? 'btn-danger' : 'btn-secondary'}
                  disabled={!steps.canAction(name, a.name)}
                  title={ast?.tooltip || a.tooltip || a.help || undefined}
                  onclick={() => steps.run(name, a.name)}
                >
                  {a.label}
                </button>
              {/each}
            </div>
          {/if}

          {#if gp}<PseudotimeActions key={name} />{/if}

          {#if panel.tool}
            <p class="tool mono">{panel.tool}</p>
          {/if}
        </div>
      {/if}
    </section>
  </div>
{/if}

<style>
  .err-muted {
    margin: 6px 0 0;
    color: var(--sc-muted);
    font-size: 12px;
    overflow-wrap: anywhere;
  }
  .linkbtn {
    border: 0;
    background: none;
    padding: 0;
    margin-left: 6px;
    color: var(--sc-link);
    font: inherit;
    cursor: pointer;
    text-decoration: underline;
  }
  .pad {
    padding: var(--sc-s-3);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .muted {
    color: var(--sc-muted);
  }
  .title {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .size {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    padding-top: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-muted);
  }
  .size.warn {
    color: var(--sc-warn-ink);
  }
  .size.over {
    color: var(--sc-danger-ink);
  }
  .mark {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-muted);
  }
  .flavor-hint {
    padding-top: 0;
    margin-top: calc(-1 * var(--sc-s-1));
  }
  .links {
    display: inline-flex;
    gap: var(--sc-s-2);
    margin-left: var(--sc-s-2);
  }
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    color: var(--sc-link);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .panel {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-4);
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
  .runwarn {
    display: inline-flex;
    color: var(--sc-warn);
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
