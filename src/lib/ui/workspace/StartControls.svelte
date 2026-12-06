<!-- Guided Pseudotime's Start (sclab dev33; approved design), at the end of its Fit section: where a closed path's
     pseudotime starts. "Start: As drawn | Total counts drop | Manual" sets the step's `start` param. Total counts drop:
     Smoothing (a log slider), the inline Start plot (cells, the smoothed curve, a marker at the drop; Expand opens it in
     a plot tab), the drop found and, when sclab is unsure of it, an amber line (Run stays enabled). Manual: the plot when
     there is one, its marker following Offset, then Offset and Reverse direction (sclab's start_offset and flip). The
     plot needs a pseudotime in the data (a run); a reason why it can't show (e.g. a Zarr in view only without total
     counts) shows instead. An open path (a drawing, or Principal curve Open): the modes other than As drawn are off; one chosen before keeps, with the amber
     "Needs a closed path · …" (Open: "The path is open: choose Start 'As drawn'") under Start. Visibility of the params follows sclab's panel_state; locked while a step
     runs and in view only. -->
<script lang="ts">
  import type { ParamSchema } from '../../backend';
  import { plots } from '../../state/plots.svelte';
  import { AS_DRAWN, COUNTS_DROP, MANUAL, pseudotime, START_MODES } from '../../state/pseudotime.svelte';
  import { isLoadFirst, steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import Icon from '../Icon.svelte';
  import StartFigure from '../plot/StartFigure.svelte';
  import NeedsLoad from './NeedsLoad.svelte';
  import ParamField from './ParamField.svelte';

  let { key }: { key: string } = $props();

  const panel = $derived(steps.panels[key]);
  const schema = $derived(steps.schema(key));
  const param = (name: string): ParamSchema | undefined => schema?.params.find((p) => p.name === name);
  const mode = $derived(pseudotime.startMode(key));
  const locked = $derived(steps.busy || ui.viewOnly);
  const lockWhy = $derived(ui.viewOnly ? 'Not available for view-only data' : steps.busy ? 'Locked while running' : '');
  // the plot and the drop describe the last run's pseudotime: hidden while the panel blocks the next run (e.g. the path
  // redrawn open), so they don't read as what Run would do
  const blocked = $derived(!!panel?.reason && !isLoadFirst(panel.reason));
  const data = $derived(blocked ? undefined : pseudotime.startPlot[key]);
  const why = $derived(pseudotime.startWhy[key] ?? '');
  const marker = $derived(pseudotime.startMarker(key));
  /** an open path: Total counts drop and Manual can't be chosen; one chosen before keeps, with sclab's reason here */
  const open = $derived(pseudotime.isClosed(key) === false);
  const openWhy = $derived(pseudotime.startOpenWhy(key));
  const segWhy = (m: string) => lockWhy || (m !== AS_DRAWN && open ? pseudotime.needsClosed(key) : '');

  // Smoothing: a slider over log10 of sclab's range, in its steps (0.25: four per decade); set on release
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
  const sm = $derived(panel?.params.smoothing);
  const smP = $derived(param('smoothing'));
  const lo = $derived(Math.log10(num(sm?.min) ?? num(smP?.min) ?? 1e-7));
  const hi = $derived(Math.log10(num(sm?.max) ?? num(smP?.max) ?? 1e-2));
  const smStep = $derived(num(smP?.step) ?? 0.25);
  let drag = $state<number | null>(null);
  const exp = $derived(drag ?? Math.log10(pseudotime.smoothing(key)));
  /** 1e-4, 1.8e-4 */
  const sci = (v: number) => v.toExponential(1).replace('.0e', 'e').replace('e+', 'e');
  const smLabel = $derived(typeof sm?.label === 'string' && sm.label ? sm.label : typeof smP?.label === 'string' ? smP.label : 'Smoothing');
  function setSmoothing(e: number) {
    drag = null;
    steps.setValue(key, 'smoothing', Number((10 ** e).toPrecision(3)));
  }

  /** Offset and Reverse direction: sclab's start_offset and flip, under the design's names */
  const manual = $derived(
    (
      [
        ['start_offset', 'Offset'],
        ['flip', 'Reverse direction'],
      ] as const
    )
      .map(([name, label]) => ({ name, p: param(name), ps: panel?.params[name] ? { ...panel.params[name], label } : undefined }))
      .filter((f) => f.p && f.ps),
  );
</script>

<div class="start">
  <div class="head">
    <span class="lab" id="start-{key}">Start</span>
    <div class="seg" role="radiogroup" aria-labelledby="start-{key}">
      {#each START_MODES as m (m)}
        <button
          type="button"
          role="radio"
          data-sc="seg"
          class:on={mode === m}
          aria-checked={mode === m}
          disabled={!!segWhy(m)}
          title={segWhy(m) || undefined}
          onclick={() => pseudotime.setStart(key, m)}>{m}</button
        >
      {/each}
    </div>
  </div>
  {#if openWhy}
    <p class="low" role="status">
      <Icon name="triangle-alert" size={14} />
      <span>{openWhy}</span>
    </p>
    <!-- an open path: the chosen mode's controls do nothing until As drawn or a closed path -->
  {:else}
    {#if mode === COUNTS_DROP && sm?.visible}
      <div class="param">
        <label for="smoothing-{key}" class="lbl">{smLabel}</label>
        <div class="slider">
          <input
            id="smoothing-{key}"
            type="range"
            min={lo}
            max={hi}
            step={smStep}
            value={exp}
            disabled={locked || !sm.enabled}
            oninput={(e) => (drag = Number(e.currentTarget.value))}
            onchange={(e) => setSmoothing(Number(e.currentTarget.value))}
          />
          <span class="val mono">{sci(10 ** exp)}</span>
        </div>
        <span class="cap mono">Range {sci(10 ** lo)}–{sci(10 ** hi)}</span>
      </div>
    {/if}

    {#if mode !== AS_DRAWN}
      {#if data}
        <div class="plot">
          <StartFigure {data} {marker} compact />
          <button type="button" class="icon-btn expand" data-sc="btn-icon" aria-label="Expand" title="Expand" onclick={() => plots.openStart(key)}>
            <Icon name="maximize-2" size={14} />
          </button>
        </div>
        {#if mode === COUNTS_DROP}
          <p class="cap">Drop at {data.position.toFixed(2)} · direction {data.flip ? 'flipped' : 'kept'}</p>
          {#if data.low_confidence}
            <p class="low">
              <Icon name="triangle-alert" size={14} />
              <span>Low confidence · check the plot</span>
            </p>
          {/if}
        {/if}
      {:else if why}
        <p class="cap"><NeedsLoad message={why} /></p>
      {/if}
    {/if}

    {#if mode === MANUAL && panel}
      {#each manual as f (f.name)}
        <ParamField step={key} p={f.p!} ps={f.ps!} value={steps.values[key]?.[f.name]} {locked} onchange={(v) => steps.setValue(key, f.name, v)} />
      {/each}
    {/if}
  {/if}
</div>

<style>
  .start {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .head {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sc-s-1);
  }
  .lab,
  .lbl {
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .seg {
    display: grid;
    grid-template-columns: repeat(3, auto);
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    box-sizing: border-box;
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-3);
    border: 0;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    background: var(--sc-surface);
    color: var(--sc-ink-2);
    font-weight: var(--sc-fw-medium);
  }
  .seg button + button {
    border-left: 1px solid var(--sc-line-strong);
  }
  .seg button.on {
    background: var(--sc-ink);
    color: var(--sc-on-accent);
    font-weight: var(--sc-fw-semibold);
  }
  .seg button:disabled {
    cursor: not-allowed;
    color: var(--sc-faint);
  }
  .seg button.on:disabled {
    background: var(--sc-surface-sunk);
    color: var(--sc-muted);
  }
  .param {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .slider {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .slider input {
    flex: 1 1 auto;
    accent-color: var(--sc-ink);
  }
  .val {
    font-size: var(--sc-fs-sm);
    min-width: 44px;
    text-align: right;
  }
  .plot {
    position: relative;
    display: flex;
    flex-direction: column;
  }
  .expand {
    position: absolute;
    top: 2px;
    right: 2px;
    width: 24px;
    height: 24px;
    background: color-mix(in srgb, var(--sc-surface) 80%, transparent);
  }
  .expand:hover {
    background: var(--sc-surface-sunk);
  }
  .cap {
    margin: 0;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .low {
    margin: 0;
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-warn-ink);
  }
  .low :global(svg) {
    color: var(--sc-warn);
  }
</style>
