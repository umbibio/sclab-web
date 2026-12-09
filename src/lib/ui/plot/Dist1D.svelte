<!-- The 1D plot (Plot.dc.html dims '1D', see plot/dist1dDraw.ts): one variable as a histogram or a density, or grouped
     as violins or strips; a canvas sized to its box (grouped rows below 150 px make the box scroll). Dragging along the
     value axis selects a range of cells: the band draws live and the range goes to `onrange` on release, with how it
     combines (selKeys: the keys held at release, once the pointer moved 4 px). Grouped, a click on a group's label
     picks its category (`oncat`, with the keys held). `cells`: the selected cells, drawn ink (violins: a gray outline with the selected cells' violin inside). -->
<script lang="ts">
  import { readTheme, type PlotTheme } from '../../plot/colormaps';
  import { distHeight, distModel, drawDist, groupAt, selectedCounts, valueAt, type DistGeometry, type DistInput } from '../../plot/dist1dDraw';
  import type { SelOp } from '../../plot/select';
  import { MOD_MOVE_PX, opOf } from '../../plot/selKeys';

  let {
    input,
    hist,
    bins,
    gkind,
    highlight,
    band = null,
    cells = null,
    right = 0,
    dim = false,
    label,
    onrange,
    oncat,
    catTip,
  }: {
    input: DistInput;
    hist: 'hist' | 'density';
    bins: string;
    gkind: 'violin' | 'strip';
    /** category codes highlighted from the legend */
    highlight: number[];
    /** the selected range (plotted units) */
    band?: [number, number] | null;
    /** the selected cells (1 = in), drawn ink */
    cells?: Uint8Array | null;
    /** px kept free on the right (the legend) */
    right?: number;
    dim?: boolean;
    label: string;
    /** a range was dragged (plotted units), and how it combines */
    onrange?: (lo: number, hi: number, op: SelOp) => void;
    /** grouped: a group's label was clicked (its category code), and how it combines */
    oncat?: (code: number, op: SelOp) => void;
    /** the tooltip over a group's label ("Select leiden = 3"), with the group's selected cells of all while a selection exists */
    catTip?: (code: number, sel: { n: number; of: number } | null) => string;
  } = $props();

  let tip = $state('');
  let wrap = $state<HTMLDivElement>();
  let cv = $state<HTMLCanvasElement>();
  let w = $state(0);
  let h = $state(0);
  let dpr = $state(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);
  let themeTick = $state(0);
  let theme = $state.raw<PlotTheme | null>(null);
  let drag = $state<{ a: number; b: number; row: number; x: number; y: number; moved: boolean } | null>(null);
  /** a press on a group's label: its code (a click picks it) */
  let press: { code: number; x: number; y: number } | null = null;
  /** the pointer is over a group's label */
  let overCat = $state(false);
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
    geo = drawDist(ctx, m, w, ch, dpr, { hist, bins, gkind, highlight, band: shown, cells, theme, right });
  });

  const local = (e: PointerEvent) => {
    const r = cv!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  function down(e: PointerEvent) {
    if (!geo || e.button !== 0) return;
    const p = local(e);
    const code = oncat ? groupAt(geo, p.x, p.y) : null;
    if (code != null) {
      press = { code, x: p.x, y: p.y };
      e.preventDefault();
      return;
    }
    if (!onrange) return;
    const at = valueAt(geo, p.x, p.y, false);
    if (!at) return;
    cv!.setPointerCapture(e.pointerId);
    drag = { a: at.v, b: at.v, row: at.row, x: p.x, y: p.y, moved: false };
    e.preventDefault();
  }

  function move(e: PointerEvent) {
    if (!geo) return;
    const p = local(e);
    if (!drag) {
      const g = oncat ? groupAt(geo, p.x, p.y) : null;
      overCat = g != null;
      tip = g != null && catTip ? catTip(g, model && cells ? (selectedCounts(model, cells)?.get(g) ?? null) : null) : '';
      return;
    }
    const at = valueAt(geo, p.x, p.y, true, drag.row >= 0 ? drag.row : null);
    if (!at) return;
    drag = { ...drag, b: at.v, moved: drag.moved || Math.hypot(p.x - drag.x, p.y - drag.y) >= MOD_MOVE_PX };
  }

  function up(e: PointerEvent) {
    const d = drag;
    const c = press;
    drag = null;
    press = null;
    if (e.type !== 'pointerup') return;
    if (c && geo) {
      const p = local(e);
      if (Math.hypot(p.x - c.x, p.y - c.y) < MOD_MOVE_PX && groupAt(geo, p.x, p.y) === c.code) oncat?.(c.code, opOf(e));
      return;
    }
    if (d?.moved && d.a !== d.b) onrange?.(Math.min(d.a, d.b), Math.max(d.a, d.b), opOf(e));
  }

  /** Draw the plot on a 2D context at `scale` (the PNG export), the area w × h CSS px. */
  export function paint(ctx: CanvasRenderingContext2D, pw: number, ph: number, scale: number, t: PlotTheme) {
    if (model) drawDist(ctx, model, pw, ph, scale, { hist, bins, gkind, highlight, band, cells, theme: t, right: 0 });
  }
</script>

<div class="wrap" class:scroll={!!input.group} class:dim bind:this={wrap}>
  <canvas
    bind:this={cv}
    aria-label={label}
    class:sel={!!onrange}
    class:pick={overCat}
    title={overCat && tip ? tip : undefined}
    style="width:{w}px;height:{ch}px"
    onpointerdown={down}
    onpointermove={move}
    onpointerleave={() => ((overCat = false), (tip = ''))}
    onpointerup={up}
    onpointercancel={up}
    onlostpointercapture={up}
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
  canvas.pick {
    cursor: pointer;
  }
</style>
