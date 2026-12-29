<!-- Periodic genes' Peak times (time-and-pca-steps §A): a histogram of the shown genes' peak times, 50 bins over one
     cycle. Dragging along the axis filters the table to that range, which wraps over the cycle's end (drag past an
     edge); a click clears it. -->
<script lang="ts">
  import type { PeriodicPeaks, ResultInfo } from '../../backend';
  import { results } from '../../state/results.svelte';
  import { steps } from '../../state/steps.svelte';
  import { toErrorInfo } from '../../state/runtime.svelte';
  import { PE_TEXT, peakBands, peakRange } from '../../periodic';
  import { fmtTime, fmtTimeRange } from '../../timeGenes';
  import Icon from '../Icon.svelte';

  let { info, size }: { info: ResultInfo; size: 'mini' | 'full' } = $props();

  const view = $derived(results.view(info.key));
  const units = $derived(info.periodic?.t_units ?? null);
  const range = $derived(view?.peak ?? null);

  let data = $state.raw<PeriodicPeaks | null>(null);
  let error = $state('');
  $effect(() => {
    void results.gen;
    // the histogram follows the group and the search, not its own range
    const group = view?.group;
    void view?.q;
    if (!view || group === undefined || steps.busy) return;
    let live = true;
    error = '';
    results.peaks($state.snapshot(view)).then(
      (d) => live && (data = d),
      (e) => {
        if (!live) return;
        const err = toErrorInfo(e);
        if (err.type !== 'Stopped') error = `${err.type}: ${err.message.split('\n')[0]}`;
      },
    );
    return () => (live = false);
  });

  let w = $state(320);
  let h = $state(140);
  const M = $derived(size === 'mini' ? { l: 34, r: 8, t: 6, b: 18 } : { l: 48, r: 16, t: 12, b: 26 });
  const pw = $derived(Math.max(10, w - M.l - M.r));
  const ph = $derived(Math.max(10, h - M.t - M.b));
  const bars = $derived.by(() => {
    const c = data?.counts ?? [];
    const max = Math.max(1, ...c);
    const bw = pw / Math.max(1, c.length);
    return { max, items: c.map((n, i) => ({ n, x: M.l + i * bw, y: M.t + ph - (n / max) * ph, w: Math.max(1, bw - 1), h: (n / max) * ph })) };
  });

  /** a drag in progress: fractions of the axis (beyond 0 or 1 wraps) */
  let drag = $state<{ a: number; b: number; moved: boolean; x: number } | null>(null);
  const live = $derived(drag && drag.moved && data ? peakRange(drag.a, drag.b, data.t_range[0], data.t_range[1]) : range);
  const bands = $derived(live && data ? peakBands(live, data.t_range[0], data.t_range[1]) : []);

  const frac = (e: PointerEvent) => {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    return (e.clientX - r.left - M.l) / pw;
  };
  function down(e: PointerEvent) {
    if (e.button !== 0 || !data) return;
    const f = Math.min(1, Math.max(0, frac(e)));
    (e.currentTarget as SVGElement).setPointerCapture?.(e.pointerId);
    drag = { a: f, b: f, moved: false, x: e.clientX };
  }
  function move(e: PointerEvent) {
    if (!drag) return;
    drag = { ...drag, b: frac(e), moved: drag.moved || Math.abs(e.clientX - drag.x) >= 4 };
  }
  function up() {
    const d = drag;
    drag = null;
    if (!d || !data) return;
    results.setPeak(info.key, d.moved ? peakRange(d.a, d.b, data.t_range[0], data.t_range[1]) : null);
  }
</script>

<div class="pk" data-peaks>
  <div class="cap1">
    {#if range}
      <span class="chip">
        <span class="chiplabel sc-num">{fmtTimeRange(range[0], range[1], units)}</span>
        <button type="button" data-sc="btn-icon" class="chipx" aria-label="Clear time range" title="Clear" onclick={() => results.setPeak(info.key, null)}>
          <Icon name="x" size={14} />
        </button>
      </span>
    {/if}
  </div>
  <div class="area" bind:clientWidth={w} bind:clientHeight={h}>
    {#if error}
      <p class="err">{error}</p>
    {:else if data}
      <svg width={w} height={h} role="img" aria-label={PE_TEXT.peaks} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={() => (drag = null)}>
        {#each bands as [a, b], i (i)}<rect class="band" data-band x={M.l + a * pw} y={M.t} width={Math.max(1, (b - a) * pw)} height={ph} />{/each}
        {#each bars.items as b, i (i)}{#if b.n}<rect class="bar" x={b.x} y={b.y} width={b.w} height={b.h} />{/if}{/each}
        <line class="axis" x1={M.l} y1={M.t + ph} x2={M.l + pw} y2={M.t + ph} />
        <text class="tick" x={M.l - 4} y={M.t + 9} text-anchor="end">{bars.max}</text>
        {#each [0, 0.5, 1] as f, i (i)}
          <text class="tick" x={M.l + f * pw} y={M.t + ph + 13} text-anchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'}>{fmtTime(data.t_range[0] + f * (data.t_range[1] - data.t_range[0]), units)}</text>
        {/each}
      </svg>
    {/if}
  </div>
</div>

<style>
  .pk {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
  }
  .cap1 {
    flex: 0 0 auto;
    display: flex;
    min-height: var(--sc-h-sm);
    align-items: center;
  }
  .area {
    flex: 1 1 0;
    min-height: 0;
    overflow: hidden;
  }
  svg {
    display: block;
    cursor: crosshair;
    touch-action: none;
    user-select: none;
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
  .bar {
    fill: var(--sc-accent);
  }
  .band {
    fill: var(--sc-accent-soft);
  }
  .chip {
    position: relative;
    display: inline-flex;
    align-items: center;
    height: var(--sc-h-sm);
    padding: 0 28px 0 var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface);
  }
  .chiplabel {
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    white-space: nowrap;
  }
  .chipx {
    position: absolute;
    right: var(--sc-s-1);
    top: 50%;
    margin-top: -10px;
    width: 20px;
    height: 20px;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-muted);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .err {
    color: var(--sc-danger);
    font-size: var(--sc-fs-sm);
  }
</style>
