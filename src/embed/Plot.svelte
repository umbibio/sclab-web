<script lang="ts">
  // The plot area (SPEC.md §2.4): the canvas, the hover tooltip, zoom and pan on the scatter, the hints, Reset zoom.
  // Inline, plain scroll and one finger move the page; Ctrl/⌘ + scroll and two fingers zoom and pan. In the modal and
  // in fullscreen (`free`) plain scroll zooms and one finger pans.
  import { onMount } from 'svelte';
  import type { View } from '../lib/plot/render';
  import { fmtValue } from '../lib/plot/encode';
  import { drawScatter, scatterRect, homeView, scatterHit, zoomAt, panBy, drawDistPlot, distNeeds, distHover, readTheme, type ScatterModel, type DistData } from './draw';
  import type { DistGeometry } from '../lib/plot/dist1dDraw';
  import { EMBED_TEXT as T } from './text';
  import { EMBED_ICONS as I } from './icons';
  import { HINT_MS } from './config';

  let {
    scatter = null,
    dist = null,
    free = false,
    touch = false,
    mac = false,
    label,
    colorName = '',
    onheight,
  }: {
    scatter?: ScatterModel | null;
    dist?: DistData | null;
    free?: boolean;
    touch?: boolean;
    mac?: boolean;
    label: string;
    colorName?: string;
    /** px the plot needs beyond its box (a 1D plot with many groups scrolls); 0 when it fits */
    onheight?: (extra: number) => void;
  } = $props();

  let wrap: HTMLDivElement | undefined = $state();
  let cv: HTMLCanvasElement | undefined = $state();
  let w = $state(0);
  let h = $state(0);
  let dpr = $state(typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);
  let view = $state<View | null>(null);
  let zoomed = $state(false);
  let tip = $state<{ x: number; y: number; title: string; value: string } | null>(null);
  let hint = $state('');
  let hintT: ReturnType<typeof setTimeout> | undefined;
  let geo: DistGeometry | null = null;
  let distH = $state(0);

  // a new model: the home view
  $effect(() => {
    if (scatter && w && h) {
      view = homeView(scatter, scatterRect(scatter, w, h));
      zoomed = false;
    }
    tip = null;
  });

  $effect(() => {
    if (!cv || !w || !h) return;
    const theme = readTheme(cv);
    if (scatter && view) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      drawScatter(cv, scatter, view, w, h, dpr, theme);
    } else if (dist) {
      const ph = distNeeds(dist, w, h);
      distH = ph;
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(ph * dpr);
      geo = drawDistPlot(cv, dist, w, ph, dpr, theme);
    }
    onheight?.(dist ? Math.max(0, Math.ceil(distH - h)) : 0);
  });

  onMount(() => {
    const ro = new ResizeObserver(() => {
      if (!wrap) return;
      w = wrap.clientWidth;
      h = wrap.clientHeight;
      dpr = devicePixelRatio || 1;
    });
    if (wrap) ro.observe(wrap);
    return () => ro.disconnect();
  });

  function showHint(text: string) {
    hint = text;
    clearTimeout(hintT);
    hintT = setTimeout(() => (hint = ''), HINT_MS);
  }

  function wheel(e: WheelEvent) {
    if (!scatter || !view) return;
    if (!free && !(e.ctrlKey || e.metaKey)) {
      showHint(mac ? T.cmdZoom : T.ctrlZoom);
      return;
    }
    e.preventDefault();
    const r = cv!.getBoundingClientRect();
    view = zoomAt(view, scatterRect(scatter, w, h), e.clientX - r.left, e.clientY - r.top, Math.exp(e.deltaY * 0.002));
    zoomed = true;
    tip = null;
    hint = '';
  }

  // pointers: drag pans (mouse, or one finger in the modal); two fingers pan and zoom
  const pts = new Map<number, { x: number; y: number }>();
  let dragged = false;
  function down(e: PointerEvent) {
    if (!scatter) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragged = false;
    if (e.pointerType !== 'touch' || free || pts.size === 2) cv!.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    const r = cv!.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    const p = pts.get(e.pointerId);
    if (p && scatter && view) {
      const rect = scatterRect(scatter, w, h);
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const d0 = Math.hypot(a.x - b.x, a.y - b.y);
        const cx0 = (a.x + b.x) / 2;
        const cy0 = (a.y + b.y) / 2;
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const [c, d] = [...pts.values()];
        const d1 = Math.hypot(c.x - d.x, c.y - d.y);
        const cx1 = (c.x + d.x) / 2;
        const cy1 = (c.y + d.y) / 2;
        let v = panBy(view, rect, cx1 - cx0, cy1 - cy0);
        if (d0 > 0 && d1 > 0) v = zoomAt(v, rect, cx1 - r.left, cy1 - r.top, d0 / d1);
        view = v;
        zoomed = true;
        dragged = true;
        return;
      }
      if (e.pointerType === 'touch' && !free) {
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) showHint(T.twoFingers);
        return;
      }
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      if (dragged || Math.hypot(dx, dy) > 3) {
        view = panBy(view, rect, dx, dy);
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        zoomed = true;
        dragged = true;
        tip = null;
      }
      return;
    }
    if (e.pointerType !== 'touch') hover(px, py);
  }
  function up(e: PointerEvent) {
    const p = pts.get(e.pointerId);
    pts.delete(e.pointerId);
    if (p && !dragged && e.pointerType === 'touch') {
      const r = cv!.getBoundingClientRect();
      hover(e.clientX - r.left, e.clientY - r.top);
    }
  }
  function hover(px: number, py: number) {
    if (scatter && view) {
      const i = scatterHit(scatter, view, w, h, px, py);
      if (i < 0) return (tip = null);
      const v = scatter.enc.valueText(i);
      const num = scatter.enc.legend.kind === 'continuous';
      tip = v ? { x: px, y: py, title: num ? colorName : v, value: num ? v : '' } : { x: px, y: py, title: `${scatter.xl} ${fmtValue(scatter.x[i])}`, value: `${scatter.yl} ${fmtValue(scatter.y[i])}` };
      return;
    }
    if (dist && geo) {
      const t = distHover(dist, geo, px, py + (wrap?.scrollTop ?? 0), fmtValue);
      tip = t ? { x: px, y: py, ...t } : null;
    }
  }
  function reset() {
    if (!scatter) return;
    view = homeView(scatter, scatterRect(scatter, w, h));
    zoomed = false;
  }
</script>

<div class="pa" class:scroll={!!dist && distH > h} bind:this={wrap} role="figure" aria-label={label}>
  <canvas
    bind:this={cv}
    class:free
    class:touch
    style:width={`${w}px`}
    style:height={`${dist ? Math.max(distH, h) : h}px`}
    onwheel={wheel}
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={(e) => pts.delete(e.pointerId)}
    onpointerleave={(e) => e.pointerType !== 'touch' && (tip = null)}
    ondblclick={reset}
  ></canvas>
  {#if tip}
    <div class="tip" style:left={`${Math.min(tip.x + 12, w - 160)}px`} style:top={`${Math.max(4, tip.y - 36)}px`}>
      <span class="t">{tip.title}</span>
      {#if tip.value}<span class="v">{tip.value}</span>{/if}
    </div>
  {/if}
  {#if zoomed && scatter}
    <button type="button" class="rz" title={T.resetZoom} aria-label={T.resetZoom} onclick={reset}>
      <svg viewBox="0 0 24 24" aria-hidden="true">{@html I.reset}</svg>
    </button>
  {/if}
  {#if hint}<div class="hint" role="status">{hint}</div>{/if}
</div>

<style>
  .pa {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }
  .pa.scroll {
    overflow-y: auto;
    scrollbar-gutter: stable;
  }
  canvas {
    display: block;
    touch-action: pan-x pan-y;
  }
  canvas.free {
    touch-action: none;
  }
  .tip {
    position: absolute;
    z-index: 2;
    display: flex;
    flex-direction: column;
    max-width: 220px;
    padding: var(--sc-s-1) var(--sc-s-2);
    border-radius: var(--sc-r-sm);
    background: var(--sc-overlay);
    color: var(--sc-on-accent);
    pointer-events: none;
    white-space: nowrap;
  }
  .tip span {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tip .v {
    font-family: var(--sc-font-mono);
  }
  .rz {
    position: absolute;
    top: var(--sc-s-1);
    right: var(--sc-s-1);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    padding: 0;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface);
    color: var(--sc-ink-2);
    cursor: pointer;
  }
  .rz svg {
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .hint {
    position: absolute;
    z-index: 2;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    padding: var(--sc-s-1) var(--sc-s-3);
    border-radius: var(--sc-r-sm);
    background: var(--sc-overlay);
    color: var(--sc-on-accent);
    white-space: nowrap;
    pointer-events: none;
  }
</style>
