<script lang="ts" module>
  export type LegendData =
    | { kind: 'cat'; items: { label: string; slot: number; count: number }[]; na: number }
    | { kind: 'num'; name: string; min: number; max: number; scale: 'viridis' | 'Oryel' }
    /** a dot plot: dot sizes (% expressing), then the mean's Oryel ramp under the layer's name (the mock's) */
    | { kind: 'dots'; name: string; min: number; max: number };
</script>

<script lang="ts">
  // The legend (SPEC.md §2.2, §2.3): a column beside the plot, or a panel over its top right (behind Legend). Category
  // names and the color's name are text.
  import { gradient } from '../lib/plot/colormaps';
  import { fmtValue } from '../lib/plot/encode';
  import { fmtNum } from '../lib/state/cellText';
  import { EMBED_TEXT as T } from './text';

  let { legend, panel = false, wide = false, dotR = 0 }: { legend: LegendData; panel?: boolean; wide?: boolean; dotR?: number } = $props();
  /** the dot plot's sizes: dots as drawn (radius dotR × √fraction, 0.8 px at least; dotFigure.ts drawDot) */
  const SIZES = [0.2, 0.5, 1];
  const dotPx = (f: number) => 2 * Math.max(0.8, dotR * Math.sqrt(f));
</script>

<div class="lg" class:panel class:wide>
  {#if legend.kind === 'cat'}
    <ul class="lgc">
      {#each legend.items as it, k (k)}
        <li title={it.count ? `${it.label} · ${it.count.toLocaleString('en-US')}` : it.label}><i style:background={`var(--sc-cat-${it.slot + 1})`}></i><span>{it.label}</span></li>
      {/each}
    </ul>
  {:else if legend.kind === 'dots'}
    <div class="lgs">
      <span>{T.pctExpressing}</span>
      {#each SIZES as f (f)}
        <div style:height={`${Math.max(16, dotPx(1))}px`}>
          <span class="sz" style:width={`${dotPx(1)}px`}><i style:width={`${dotPx(f)}px`} style:height={`${dotPx(f)}px`}></i></span>{Math.round(f * 100)}%
        </div>
      {/each}
    </div>
    <div class="lgr">
      <span class="mono">{legend.name}</span>
      <div class="ramp"><i style:background={gradient('Oryel')}></i><span class="ends"><span>{fmtNum(legend.max)}</span><span>{fmtNum(legend.min)}</span></span></div>
    </div>
  {:else}
    <div class="lgr">
      <span class="mono">{legend.name}</span>
      <div class="ramp"><i style:background={gradient(legend.scale)}></i><span class="ends"><span>{fmtValue(legend.max)}</span><span>{fmtValue(legend.min)}</span></span></div>
    </div>
  {/if}
</div>

<style>
  .lg {
    flex: 0 0 124px; /* config.ts LEGEND_COL_PX */
    min-width: 0;
    padding: var(--sc-s-2) var(--sc-s-2) var(--sc-s-2) var(--sc-s-half);
    overflow: auto;
    scrollbar-gutter: stable;
  }
  .lg.wide {
    flex-basis: 164px; /* LEGEND_COL_WIDE_PX */
  }
  .lg.panel {
    position: absolute;
    z-index: 3;
    right: var(--sc-s-1);
    top: var(--sc-s-1);
    max-height: calc(100% - 12px);
    max-width: 60%;
    padding: var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
  }
  .lgc {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .lgc li {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    height: 20px;
    white-space: nowrap;
  }
  .lgc li span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .lgc i {
    flex: none;
    width: 9px;
    height: 9px;
    border-radius: var(--sc-r-full);
  }
  .lgs {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-half);
    margin-bottom: var(--sc-s-3);
  }
  /* a size and its "%": the dots centered in a column as wide as the largest */
  .lgs div {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
  }
  .lgs .sz {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
  }
  .lgs i {
    flex: none;
    border-radius: var(--sc-r-full);
    background: var(--sc-gray-9);
  }
  .lgr {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .lgr > span {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .ramp {
    display: flex;
    gap: var(--sc-s-1);
    height: 96px;
  }
  .ramp i {
    width: 10px;
    border-radius: var(--sc-r-xs);
  }
  .ends {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
  }
  .mono {
    font-family: var(--sc-font-mono);
  }
</style>
