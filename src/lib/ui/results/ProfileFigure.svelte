<!-- Periodic genes' Profile (time-and-pca-steps §A): the gene's binned values (dots) and its fit (line) over one cycle,
     a tick at the peak time; caption "SAG1 · peak 0.31 · amplitude 1.24 · adj. p 2.1e-8", and the bins left out. The
     gene: the row last clicked, else the first row's. -->
<script lang="ts">
  import type { PeriodicProfile, ResultInfo } from '../../backend';
  import { geneLabels } from '../../state/geneLabels.svelte';
  import { fmtNum } from '../../state/resultKinds';
  import { results } from '../../state/results.svelte';
  import { steps } from '../../state/steps.svelte';
  import { toErrorInfo } from '../../state/runtime.svelte';
  import { PE_TEXT, profileCaption } from '../../periodic';
  import { fmtTime } from '../../timeGenes';

  let { info, size }: { info: ResultInfo; size: 'mini' | 'full' } = $props();

  const view = $derived(results.view(info.key));
  const units = $derived(info.periodic?.t_units ?? null);
  /** the first row the table shows, when none is picked */
  const first = $derived.by(() => {
    const t = results.lastTable.get(info.key);
    const at = t?.columns.indexOf('gene') ?? -1;
    return t && at >= 0 && t.rows.length ? String(t.rows[0][at]) : null;
  });
  let fetched = $state<string | null>(null);
  /** the Periodic list of a run that found none: no gene to draw, not one picked or listed before */
  const none = $derived(info.periodic?.n_periodic === 0 && view?.group === 'periodic');
  const gene = $derived(none ? null : (view?.gene ?? first ?? fetched));

  // a plot tab opened on its own has no table behind it: ask for the first row
  $effect(() => {
    void results.gen;
    if (none || view?.gene || first || !view || steps.busy) return;
    let live = true;
    results.table(info, view, { offset: 0, limit: 1 }).then(
      (t) => {
        const at = t.columns.indexOf('gene');
        if (live && t.rows.length) fetched = String(t.rows[0][at]);
      },
      () => {},
    );
    return () => (live = false);
  });

  let data = $state.raw<PeriodicProfile | null>(null);
  let error = $state('');
  $effect(() => {
    void results.gen;
    const g = gene;
    if (!g || steps.busy) return;
    let live = true;
    error = '';
    results.profile(g).then(
      (d) => live && (data = d),
      (e) => {
        if (!live) return;
        const err = toErrorInfo(e);
        if (err.type !== 'Stopped') error = `${err.type}: ${err.message.split('\n')[0]}`;
      },
    );
    return () => (live = false);
  });
  const shown = $derived(data && data.gene === gene ? data : null);

  let w = $state(320);
  let h = $state(140);
  const M = $derived(size === 'mini' ? { l: 34, r: 8, t: 6, b: 18 } : { l: 48, r: 16, t: 12, b: 26 });
  const plot = $derived.by(() => {
    const d = shown;
    if (!d) return null;
    const [tmin, tmax] = d.t_range;
    const all = [...d.values, ...d.fit];
    let lo = Math.min(...all);
    let hi = Math.max(...all);
    const pad = (hi - lo) * 0.08 || 0.5;
    lo -= pad;
    hi += pad;
    const pw = Math.max(10, w - M.l - M.r);
    const ph = Math.max(10, h - M.t - M.b);
    const x = (t: number) => M.l + ((t - tmin) / (tmax - tmin)) * pw;
    const y = (v: number) => M.t + ph - ((v - lo) / (hi - lo)) * ph;
    return {
      x,
      y,
      tmin,
      tmax,
      bottom: M.t + ph,
      right: M.l + pw,
      yTicks: [lo + pad, hi - pad],
      xTicks: [tmin, (tmin + tmax) / 2, tmax],
      line: d.fit.map((v, i) => `${i ? 'L' : 'M'}${x(d.fit_times[i]).toFixed(1)} ${y(v).toFixed(1)}`).join(''),
      dots: d.values.map((v, i) => ({ x: x(d.times[i]), y: y(v) })),
      peak: d.peak_time === null ? null : x(d.peak_time),
    };
  });
  const caption = $derived(shown ? profileCaption(geneLabels.short(shown.gene), shown.peak_time, shown.amplitude, shown.padj, units, shown.peak_value) : '');
</script>

<div class="pf" data-profile={shown?.gene ?? ''}>
  <div class="cap1" title={shown ? geneLabels.tip(shown.gene) : undefined}>{caption}</div>
  <div class="area" bind:clientWidth={w} bind:clientHeight={h}>
    {#if none}
      <p class="empty">{PE_TEXT.none(Number(info.params.alpha))}</p>
    {:else if error}
      <p class="err">{error}</p>
    {:else if plot}
      <svg width={w} height={h} role="img" aria-label="{PE_TEXT.profile} · {caption}">
        <line class="axis" x1={M.l} y1={plot.bottom} x2={plot.right} y2={plot.bottom} />
        <line class="axis" x1={M.l} y1={M.t} x2={M.l} y2={plot.bottom} />
        {#each plot.yTicks as v, i (i)}<text class="tick" x={M.l - 4} y={plot.y(v) + 3} text-anchor="end">{fmtNum(v)}</text>{/each}
        {#each plot.xTicks as t, i (i)}
          <text class="tick" x={plot.x(t)} y={plot.bottom + 13} text-anchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'}>{fmtTime(t, units)}</text>
        {/each}
        {#if plot.peak !== null}<line class="peak" data-peak x1={plot.peak} y1={M.t} x2={plot.peak} y2={plot.bottom} />{/if}
        <path class="fit" d={plot.line} />
        {#each plot.dots as p, i (i)}<circle class="dot" cx={p.x} cy={p.y} r={size === 'mini' ? 2.5 : 3.5} />{/each}
      </svg>
    {/if}
  </div>
  {#if info.periodic?.dropped}<div class="note" data-dropped>{PE_TEXT.dropped(info.periodic.dropped)}</div>{/if}
</div>

<style>
  .pf {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
  }
  .cap1 {
    flex: 0 0 auto;
    min-height: var(--sc-lh-snug);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .area {
    flex: 1 1 0;
    min-height: 0;
    overflow: hidden;
  }
  svg {
    display: block;
  }
  .axis {
    stroke: var(--sc-line-strong);
    stroke-width: 1;
  }
  .tick {
    fill: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    font-family: var(--sc-font-ui);
  }
  .fit {
    fill: none;
    stroke: var(--sc-accent);
    stroke-width: 1.5;
  }
  .peak {
    stroke: var(--sc-ink-2);
    stroke-width: 1;
    stroke-dasharray: 3 3;
  }
  .dot {
    fill: var(--sc-ink);
  }
  .note {
    flex: 0 0 auto;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .empty {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .err {
    color: var(--sc-danger);
    font-size: var(--sc-fs-sm);
  }
</style>
