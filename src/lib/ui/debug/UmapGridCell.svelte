<!-- One panel of the debug UMAP explorer: its values and time above a square canvas (device pixel ratio aware), and
     "Use these" (off with the reason as its tooltip when the steps can't record the panel's values). -->
<script lang="ts">
  import type { Encoded } from '../../plot/encode';
  import { readTheme } from '../../plot/colormaps';
  import { drawPanel, type PanelData } from '../../plot/umapGridDraw';
  import { GRID_TEXT } from '../../state/umapGrid.svelte';

  let { panel, enc, label, time, why, onuse }: { panel: PanelData; enc: Encoded; label: string; time: string; why: string | null; onuse: () => void } =
    $props();

  const SIDE = 200;
  let canvas = $state<HTMLCanvasElement>();

  $effect(() => {
    const cv = canvas;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(SIDE * dpr);
    cv.height = Math.round(SIDE * dpr);
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    drawPanel(ctx, panel, enc, readTheme(cv), { l: 0, t: 0, w: SIDE, h: SIDE }, dpr);
  });
</script>

<figure class="cell" data-grid-panel={label}>
  <figcaption>
    <span class="mono label">{label}</span>
    <span class="mono cap">{time}</span>
  </figcaption>
  <canvas bind:this={canvas} style="width:{SIDE}px;height:{SIDE}px" aria-label="UMAP {label}"></canvas>
  <button type="button" class="btn btn-sm" data-sc="btn-secondary" data-grid-use aria-disabled={why ? 'true' : undefined} title={why ?? undefined} onclick={() => !why && onuse()}
    >{GRID_TEXT.use}</button
  >
</figure>

<style>
  .cell {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    width: 200px;
  }
  figcaption {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--sc-fs-sm);
  }
  .label {
    color: var(--sc-ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  canvas {
    display: block;
    border-radius: var(--sc-r-md);
  }
  .btn {
    align-self: flex-start;
  }
</style>
