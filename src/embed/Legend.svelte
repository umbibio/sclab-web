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

  let { legend, panel = false, wide = false }: { legend: LegendData; panel?: boolean; wide?: boolean } = $props();
</script>

<div class="lg" class:panel class:wide>
  {#if legend.kind === 'cat'}
    <ul class="lgc">
      {#each legend.items as it, k (k)}
        <li title={it.count ? `${it.label} · ${it.count.toLocaleString('en-US')}` : it.label}><i style:background={`var(--sc-cat-${it.slot + 1})`}></i><span>{it.label}</span></li>
      {/each}
    </ul>
  {:else if legend.kind === 'dots'}
    <div class="lgs"><span>{T.pctExpressing}</span><i></i><i></i><i></i></div>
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
    flex: 0 0 124px;
    min-width: 0;
    padding: var(--sc-s-2) var(--sc-s-2) var(--sc-s-2) var(--sc-s-half);
    overflow: auto;
    scrollbar-gutter: stable;
  }
  .lg.wide {
    flex-basis: 164px;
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
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-1);
    margin-bottom: var(--sc-s-3);
  }
  .lgs span {
    flex: 1 0 100%;
  }
  .lgs i {
    border-radius: var(--sc-r-full);
    background: var(--sc-gray-9);
  }
  /* the dot plot's sizes at 20%, 50% and 100% of its 22 px pitch (radius 0.45 × pitch × √fraction) */
  .lgs i:nth-of-type(1) {
    width: 9px;
    height: 9px;
  }
  .lgs i:nth-of-type(2) {
    width: 14px;
    height: 14px;
  }
  .lgs i:nth-of-type(3) {
    width: 20px;
    height: 20px;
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
