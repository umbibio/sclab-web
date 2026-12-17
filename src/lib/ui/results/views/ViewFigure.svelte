<!-- A plotly figure view (docs/contracts/sclab-dev76-ui.md §3; ./figure.ts): full width of the pane, the layout's
     height else 420 px, the app's font and background with the figure's own colors, the mode bar reduced to Download
     PNG and SVG. plotly.js loads on the first figure; the box keeps the figure's height meanwhile. -->
<script lang="ts">
  import { theme } from '../../../theme/theme.svelte';
  import { toErrorInfo } from '../../../state/runtime.svelte';
  import { FIGURE_TEXT, figureConfig, figureHeight, figureLayout, figureTheme, imageName, loadPlotly, type FigureView, type PlotlyLike } from './figure';

  let { view, label }: { view: FigureView; label: string } = $props();

  let el = $state<HTMLDivElement>();
  let plotly = $state.raw<PlotlyLike | null>(null);
  let error = $state('');
  const height = $derived(figureHeight(view.figure));

  $effect(() => {
    let live = true;
    loadPlotly().then(
      (p) => live && (plotly = p),
      (e) => live && (error = FIGURE_TEXT.cantShow(toErrorInfo(e).message.split('\n')[0])),
    );
    return () => (live = false);
  });

  // draw, and draw again with the theme (the app's font and ink)
  $effect(() => {
    const P = plotly;
    const box = el;
    void theme.id;
    if (!P || !box) return;
    const data = (Array.isArray(view.figure.data) ? view.figure.data : []) as unknown[];
    P.react(box, data, figureLayout(view.figure, figureTheme(box)), figureConfig(P, imageName(view.title, label))).catch((e: unknown) => {
      error = FIGURE_TEXT.cantShow(toErrorInfo(e).message.split('\n')[0]);
    });
  });

  // the pane's width changes without a window resize (the inspector, the list)
  $effect(() => {
    const P = plotly;
    const box = el;
    if (!P || !box) return;
    const ro = new ResizeObserver(() => P.Plots.resize(box));
    ro.observe(box);
    return () => {
      ro.disconnect();
      P.purge(box);
    };
  });
</script>

<div class="vf">
  {#if error}
    <p class="err">{error}</p>
  {:else}
    <div class="plot" bind:this={el} style="height:{height}px"></div>
  {/if}
</div>

<style>
  .vf {
    width: 100%;
    min-width: 0;
    padding: 0 var(--sc-s-4);
    box-sizing: border-box;
  }
  .plot {
    width: 100%;
  }
  .err {
    padding: var(--sc-s-2) 0;
    font-size: var(--sc-fs-sm);
    color: var(--sc-danger-ink);
  }
</style>
