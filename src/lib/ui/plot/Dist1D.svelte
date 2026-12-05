<!-- The 1D plot (Plot.dc.html dims '1D', see plot/dist1dDraw.ts): one variable as a histogram or a density, or grouped
     as violins or strips; a canvas sized to its box (grouped rows below 150 px make the box scroll). Dragging along the
     value axis selects a range of cells: the band draws live and the range goes to `onrange` on release. -->
<script lang="ts">
  import { readTheme, type PlotTheme } from '../../plot/colormaps';
  import { distHeight, distModel, drawDist, valueAt, type DistGeometry, type DistInput } from '../../plot/dist1dDraw';

  let {
    input,
    hist,
    bins,
    gkind,
    highlight,
    band = null,
    right = 0,
    dim = false,
    label,
    onrange,
  }: {
    input: DistInput;
    hist: 'hist' | 'density';
    bins: string;
    gkind: 'violin' | 'strip';
    /** category codes highlighted from the legend */
    highlight: number[];
    /** the selected range (plotted units) */
    band?: [number, number] | null;
    /** px kept free on the right (the legend) */
    right?: number;
    dim?: boolean;
    label: string;
    /** a range was dragged (plotted units) */
    onrange?: (lo: number, hi: number) => void;
  } = $props();

  let wrap = $state<HTMLDivElement>();
  let cv = $state<HTMLCanvasElement>();
  let w = $state(0);
  let h = $state(0);
  let dpr = $state(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);
  let themeTick = $state(0);
  let theme = $state.raw<PlotTheme | null>(null);
  let drag = $state<{ a: number; b: number; row: number; x: number; y: number; moved: boolean } | null>(null);
  let geo: DistGeometry | null = null;

  $effect(() => {
    if (!wrap) return;
    const ro = new ResizeObserver(() => {
      w = wrap!.clientWidth;
      h = wrap!.clientHeight;
      dpr = window.devicePixelRatio || 1;
    });
    ro.observe(wrap);
    w = wrap.clientWidth;
    h = wrap.clientHeight;
    const bump = () => themeTick++;
    const mo = new MutationObserver(bump);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    mo.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  });

  $effect(() => {
    void themeTick;
    if (cv) theme = readTheme(cv);
  });

  /** values and groups: computed once per data (quartiles, violin shapes) */
  const model = $derived(distModel(input));
  const ch = $derived(model && w > 0 && h > 0 ? distHeight(model, w, h, right) : h);
  const shown = $derived<[number, number] | null>(drag ? [Math.min(drag.a, drag.b), Math.max(drag.a, drag.b)] : band);

  $effect(() => {
    const m = model;
    if (!cv || !theme || !m || w <= 0 || ch <= 0) return;
    const W = Math.round(w * dpr);
    const H = Math.round(ch * dpr);
    if (cv.width !== W) cv.width = W;
    if (cv.height !== H) cv.height = H;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    geo = drawDist(ctx, m, w, ch, dpr, { hist, bins, gkind, highlight, band: shown, theme, right });
  });

  const local = (e: PointerEvent) => {
    const r = cv!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  function down(e: PointerEvent) {
    if (!onrange || !geo || e.button !== 0) return;
    const p = local(e);
    const at = valueAt(geo, p.x, p.y, false);
    if (!at) return;
    cv!.setPointerCapture(e.pointerId);
    drag = { a: at.v, b: at.v, row: at.row, x: p.x, y: p.y, moved: false };
    e.preventDefault();
  }

  function move(e: PointerEvent) {
    if (!drag || !geo) return;
    const p = local(e);
    const at = valueAt(geo, p.x, p.y, true, drag.row >= 0 ? drag.row : null);
    if (!at) return;
    drag = { ...drag, b: at.v, moved: drag.moved || Math.abs(p.x - drag.x) + Math.abs(p.y - drag.y) > 3 };
  }

  function up() {
    const d = drag;
    drag = null;
    if (d?.moved && d.a !== d.b) onrange?.(Math.min(d.a, d.b), Math.max(d.a, d.b));
  }

  /** Draw the plot on a 2D context at `scale` (the PNG export), the area w × h CSS px. */
  export function paint(ctx: CanvasRenderingContext2D, pw: number, ph: number, scale: number, t: PlotTheme) {
    if (model) drawDist(ctx, model, pw, ph, scale, { hist, bins, gkind, highlight, band, theme: t, right: 0 });
  }
</script>

<div class="wrap" class:scroll={!!input.group} class:dim bind:this={wrap}>
  <canvas
    bind:this={cv}
    aria-label={label}
    class:sel={!!onrange}
    style="width:{w}px;height:{ch}px"
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
  ></canvas>
</div>

<style>
  .wrap {
    position: absolute;
    inset: 0;
    overflow: hidden;
  }
  .wrap.scroll {
    overflow-x: hidden;
    overflow-y: auto;
  }
  .wrap.dim {
    opacity: 0.6;
  }
  canvas {
    display: block;
  }
  canvas.sel {
    cursor: crosshair;
    touch-action: none;
  }
</style>
