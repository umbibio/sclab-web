<script lang="ts">
  // The plot area (SPEC.md §2.4): the canvas, the hover tooltip, zoom and pan on the scatter, the hints, Reset zoom.
  // Inline, plain scroll and one finger move the page; Ctrl/⌘ + scroll and two fingers zoom and pan. In the modal and
  // in fullscreen (`free`) plain scroll zooms and one finger pans. Violins by group and Trend: the app's Genes tab chart (a fixed y
  // axis, the groups fitted to the width beside it); Dot plot: the app's dot plot, cells fitted to the box (gene names
  // on top), scrolling past the least cell size. A tap on a group's label names it (the tooltip); the figure's accessible
  // description lists the groups ("Groups: …").
  import { onMount } from 'svelte';
  import type { View } from '../lib/plot/render';
  import { fmtValue } from '../lib/plot/encode';
  import { drawScatter, scatterRect, homeView, scatterHit, zoomAt, panBy, drawDistPlot, distNeeds, distHover, readTheme, type ScatterModel, type DistData } from './draw';
  import { AXIS_W, genesTheme, genesPaint, genesHover, dotsLayout, drawDots, dotsHover, dotsLabel, dotRadius, groupNamesOf, type GenesData, type GenesDrawn, type DotsData } from './draw';
  import type { DotLayout } from '../lib/plot/dotFigure';
  import type { DistGeometry } from '../lib/plot/dist1dDraw';
  import { EMBED_TEXT as T } from './text';
  import { EMBED_ICONS as I } from './icons';
  import { HINT_MS } from './config';
  import { dismissOn } from './dismiss';
  import { changesLater } from './defer';

  let {
    scatter = null,
    dist = null,
    genes = null,
    dots = null,
    free = false,
    touch = false,
    mac = false,
    label,
    colorName = '',
    onheight,
    ondots,
    onnarrow,
    splitReserve = 0,
  }: {
    scatter?: ScatterModel | null;
    dist?: DistData | null;
    /** Violins by group, Trend */
    genes?: GenesData | null;
    /** Dot plot */
    dots?: DotsData | null;
    free?: boolean;
    touch?: boolean;
    mac?: boolean;
    label: string;
    colorName?: string;
    /** px the plot needs beyond its box (a 1D plot with many groups scrolls); 0 when it fits */
    onheight?: (extra: number) => void;
    /** the dot plot's full dot radius (px), for the legend's sizes */
    ondots?: (rmax: number) => void;
    /** a split chart drawn unsplit at this width (too narrow for its violins) */
    onnarrow?: (narrow: boolean) => void;
    /** px of the split's legend column, hidden while the chart is drawn unsplit: the split is judged as if it were there */
    splitReserve?: number;
  } = $props();

  let wrap: HTMLDivElement | undefined = $state();
  let cv: HTMLCanvasElement | undefined = $state();
  let w = $state(0);
  let h = $state(0);
  let dpr = $state(typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);
  let view = $state<View | null>(null);
  let zoomed = $state(false);
  let tip = $state<{ x: number; y: number; title: string; value: string } | null>(null);
  let tipW = $state(0);
  let tipH = $state(0);
  let hint = $state('');
  let hintT: ReturnType<typeof setTimeout> | undefined;
  let geo: DistGeometry | null = null;
  let distH = $state(0);
  // gene plots: the y axis canvas, the chart's scroller and canvas; the unit, bin or cell under the pointer
  let axCv: HTMLCanvasElement | undefined = $state();
  let gsc: HTMLDivElement | undefined = $state();
  let gcv: HTMLCanvasElement | undefined = $state();
  let gHov = $state(-1);
  let dHov = $state<{ gi: number; ci: number } | null>(null);
  let gDrawn: GenesDrawn | null = null;
  let dL: DotLayout | null = null;
  /** the chart's size (CSS px): wider (Violins by group) or larger (Dot plot) than the box scrolls */
  let gw = $state(0);
  let gh = $state(0);

  // a split drawn unsplit, told after this frame's layout (its note changes the plot's height: not in a resize round)
  const narrowLater = changesLater((n: boolean) => onnarrow?.(n), (f) => requestAnimationFrame(f));
  // Violins by group, Trend: fitted to the box (no sideways scroll); the canvases' CSS size only through gw / gh (bound below)
  $effect(() => {
    const hv = gHov;
    if (!genes || !axCv || !gcv || !w || !h) return;
    const r = genesPaint(axCv, gcv, genes, genesTheme(gcv), w, h, dpr, hv, w - splitReserve);
    if (!r) return;
    gw = r.cw;
    gh = r.ch;
    gDrawn = r.g;
    narrowLater(r.g.narrow);
    onheight?.(0);
  });
  // Dot plot
  $effect(() => {
    const hv = dHov;
    if (!dots || !gcv || !w || !h) return;
    const probe = gcv.getContext('2d');
    if (!probe) return;
    const L = dotsLayout(probe, dots, gsc?.clientWidth || w, gsc?.clientHeight || h);
    gw = L.W;
    gh = L.H;
    gcv.width = Math.round(L.W * dpr);
    gcv.height = Math.round(L.H * dpr);
    drawDots(probe, dots, L, dpr, hv);
    dL = L;
    ondots?.(dotRadius(L));
    // rows past the box: the frame height that shows them all (as a 1D plot's)
    onheight?.(Math.max(0, Math.ceil(L.H - (gsc?.clientHeight || h))));
  });
  // a new chart: no hover left from the last one
  $effect(() => {
    void genes;
    void dots;
    gHov = -1;
    dHov = null;
    tip = null;
  });

  function gMove(e: PointerEvent) {
    if (!gcv || !wrap) return;
    const r = gcv.getBoundingClientRect();
    const wr = wrap.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const at = { x: e.clientX - wr.left, y: e.clientY - wr.top };
    if (genes && gDrawn) {
      const t = genesHover(genes, gDrawn, x, y);
      gHov = t ? t.i : -1;
      tip = t ? { ...at, title: t.title, value: t.value } : null;
    } else if (dots && dL) {
      const t = dotsHover(dots, dL, x, y);
      dHov = t ? { gi: t.gi, ci: t.ci } : null;
      // a group's label: its full name
      const g = t ? null : dotsLabel(dL, x, y);
      tip = t ? { ...at, title: t.title, value: t.value } : g ? { ...at, title: g, value: '' } : null;
    }
  }
  function gLeave(e: PointerEvent) {
    if (e.pointerType === 'touch') return;
    gHov = -1;
    dHov = null;
    tip = null;
  }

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
    // the tooltip closes on a tap or click outside the plot, a scroll, Escape (a touch leaves no pointerleave)
    const off = dismissOn(window, () => wrap, () => {
      if (!tip) return;
      tip = null;
      gHov = -1;
      dHov = null;
    });
    return () => {
      ro.disconnect();
      off();
    };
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
  /** the accessible description: the group names in full (HANDOFF "Group labels …": Access) */
  const groupsText = $derived(T.groupNames(groupNamesOf(dist, genes, dots)));
  const uid = $props.id();

  function reset() {
    if (!scatter) return;
    view = homeView(scatter, scatterRect(scatter, w, h));
    zoomed = false;
  }
</script>

<div class="pa" class:scroll={!!dist && distH > h} class:gp={!!genes || !!dots} bind:this={wrap} role="figure" aria-label={label} aria-describedby={groupsText ? `${uid}-groups` : undefined}>
  {#if groupsText}<span id="{uid}-groups" class="vh" data-groups-desc>{groupsText}</span>{/if}
  {#if genes || dots}
    {#if genes}<canvas class="ax" bind:this={axCv} style:width={`${AXIS_W}px`} style:height={`${gh}px`}></canvas>{/if}
    <div class="gs" class:both={!!dots} bind:this={gsc}>
      <canvas
        bind:this={gcv}
        style:width={`${gw}px`}
        style:height={`${gh}px`}
        onpointermove={gMove}
        onpointerdown={(e) => e.pointerType === 'touch' && gMove(e)}
        onpointerleave={gLeave}
      ></canvas>
    </div>
  {:else}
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
  {/if}
  {#if tip}
    <div class="tip" bind:offsetWidth={tipW} bind:offsetHeight={tipH} style:left={`${Math.max(4, Math.min(tip.x + 12, w - tipW - 4))}px`} style:top={`${Math.max(4, Math.min(tip.y - 36, h - tipH - 4))}px`}>
      <span class="t">{tip.title}</span>
      {#each tip.value ? tip.value.split(' · ') : [] as line, k (k)}<span class="v">{line}</span>{/each}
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
  .vh {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
    border: 0;
  }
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
  .pa.gp {
    display: flex;
  }
  .ax {
    flex: none;
  }
  .gs {
    flex: 1 1 auto;
    min-width: 0;
    overflow-x: auto;
    overflow-y: hidden;
  }
  .gs.both {
    overflow-y: auto;
    scrollbar-gutter: stable;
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
  }
  /* every value readable: one line per value (" · " apart in the text), long names wrap */
  .tip span {
    overflow-wrap: anywhere;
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
