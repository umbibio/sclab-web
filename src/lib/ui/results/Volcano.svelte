<!-- Volcano figure of a DE result group: logFC x -log10 adj. p (`result.volcano`), drawn on one canvas (thousands of points).
     mini = the 160 px figure of the result view; full = a plot tab (axis titles, the top 10 genes labeled). Dashed lines at
     |logFC| 1 and the adj. p cut-off (LayoutB). Hover shows the gene (and rings it in the table, and the other way round);
     a click acts like a table click (`onpick`, true = Cmd/Ctrl); dragging draws a box (`onbrush`) that filters the table. -->
<script lang="ts">
  import { fmtInt } from '../../state/clock.svelte';
  import { results, type Brush, type VolcanoData } from '../../state/results.svelte';
  import { steps } from '../../state/steps.svelte';
  import { toErrorInfo } from '../../state/runtime.svelte';
  import { fmtNum } from '../../state/resultKinds';
  import { clamp, drawVolcano, LFC_CUT, volcanoTheme, type VolcanoDraw, type VolcanoTheme } from '../../plot/volcanoFigure';

  let {
    resultKey,
    group,
    identity,
    size,
    selected = null,
    padj = 0.05,
    brush = null,
    brushCount = $bindable(0),
    onpick,
    onbrush,
  }: {
    resultKey: string;
    group: string;
    identity: string | null;
    size: 'mini' | 'full';
    selected?: string | null;
    /** adj. p cut-off: the threshold line and what counts as significant; null: no cut-off (no line, 0.05 colors) */
    padj?: number | null;
    brush?: Brush | null;
    /** points inside the box */
    brushCount?: number;
    onpick: (gene: string, newTab: boolean) => void;
    onbrush: (b: Brush | null) => void;
  } = $props();

  const pCut = $derived(-Math.log10(padj ?? 0.05));
  const DRAG_MIN = 4;
  const mini = $derived(size === 'mini');
  const M = $derived(mini ? { l: 40, r: 8, t: 6, b: 32 } : { l: 56, r: 24, t: 16, b: 44 });

  let data = $state.raw<(VolcanoData & { tag: string }) | null>(null);
  let loading = $state(false);
  let error = $state('');
  let seq = 0;

  const tag = $derived(`${resultKey}|${group}|${identity ?? ''}`);
  const shown = $derived(data && data.tag === tag ? data : (results.lastVolcano.get(tag) ?? null));
  /** y is the score (methods without p-values): no cut-off line, y may be negative */
  const byScore = $derived(shown?.y_kind === 'score');

  // fetch when the group changes or the list reloads; while a step runs, Python is busy: wait
  $effect(() => {
    void results.gen;
    const t = tag;
    if (steps.busy) return;
    const n = ++seq;
    loading = true;
    error = '';
    results.volcano(resultKey, group, identity).then(
      (d) => {
        if (n !== seq) return;
        data = { ...d, tag: t };
        results.lastVolcano.set(t, data);
        loading = false;
      },
      (e) => {
        if (n !== seq) return;
        loading = false;
        const info = toErrorInfo(e);
        if (info.type !== 'Stopped') error = `${info.type}: ${info.message.split('\n')[0]}`;
      },
    );
  });

  let wrap = $state<HTMLDivElement>();
  let canvas = $state<HTMLCanvasElement>();
  let w = $state(0);
  let h = $state(0);
  let hover = $state<{ i: number; x: number; y: number } | null>(null);
  /** A box being drawn (pixels). */
  let drag = $state<{ x0: number; y0: number; x1: number; y1: number; moved: boolean } | null>(null);
  let dragged = false;

  $effect(() => {
    if (!wrap) return;
    const ro = new ResizeObserver(() => {
      w = wrap!.clientWidth;
      h = wrap!.clientHeight;
    });
    ro.observe(wrap);
    w = wrap.clientWidth;
    h = wrap.clientHeight;
    return () => ro.disconnect();
  });

  const quantile = (a: number[], q: number) => {
    if (!a.length) return 0;
    const s = Float64Array.from(a).sort();
    return s[Math.min(s.length - 1, Math.floor(q * s.length))];
  };

  /** Axis ranges: symmetric x, y from 0; the extremes beyond the 99.9th percentile sit on the frame. */
  const range = $derived.by(() => {
    const d = shown;
    if (!d || !d.genes.length) return { xmax: 2, ymin: 0, ymax: 2 };
    const xmax = Math.max(2, Math.ceil(quantile(d.logfc.map(Math.abs), 0.999)));
    const ymax = Math.max(2, Math.ceil(quantile(d.neglog10_padj, 0.999)));
    const ymin = d.y_kind === 'score' ? Math.min(0, Math.floor(quantile(d.neglog10_padj, 0.001))) : 0;
    return { xmax, ymin, ymax };
  });


  /** Pixel positions of the points at the current size. */
  const pos = $derived.by(() => {
    const d = shown;
    const n = d ? d.genes.length : 0;
    const px = new Float32Array(n);
    const py = new Float32Array(n);
    if (d && w > 0 && h > 0) {
      const pw = Math.max(10, w - M.l - M.r);
      const ph = Math.max(10, h - M.t - M.b);
      const { xmax, ymin, ymax } = range;
      for (let i = 0; i < n; i++) {
        px[i] = M.l + ((clamp(d.logfc[i], -xmax, xmax) + xmax) / (2 * xmax)) * pw;
        py[i] = M.t + ph - ((clamp(d.neglog10_padj[i], ymin, ymax) - ymin) / (ymax - ymin)) * ph;
      }
    }
    return { px, py };
  });

  /** -1 down, 1 up, 0 not significant. */
  const cls = $derived.by(() => {
    const d = shown;
    const n = d ? d.genes.length : 0;
    const c = new Int8Array(n);
    if (d) for (let i = 0; i < n; i++) c[i] = (d.y_kind === 'score' || d.neglog10_padj[i] >= pCut) && Math.abs(d.logfc[i]) >= LFC_CUT ? (d.logfc[i] > 0 ? 1 : -1) : 0;
    return c;
  });

  const index = $derived(new Map((shown?.genes ?? []).map((g, i) => [g, i])));
  const selIndex = $derived(selected ? (index.get(selected) ?? -1) : -1);
  /** The point of the gene the table hovers (when the pointer is not on a point here). */
  const rowIndex = $derived(results.hoverGene ? (index.get(results.hoverGene) ?? -1) : -1);

  // points inside the box
  $effect(() => {
    const d = shown;
    const b = brush;
    if (!d || !b) {
      brushCount = 0;
      return;
    }
    let n = 0;
    for (let i = 0; i < d.genes.length; i++) if (inBox(d, i, b)) n++;
    brushCount = n;
  });

  function inBox(d: VolcanoData, i: number, b: Brush) {
    return d.logfc[i] >= b.x0 && d.logfc[i] <= b.x1 && d.neglog10_padj[i] >= b.y0 && d.neglog10_padj[i] <= b.y1;
  }

  /** What the figure shows now (the hovered point and the box being drawn are not part of a snapshot). */
  function figure(theme: VolcanoTheme, live: boolean): VolcanoDraw {
    return {
      w,
      h,
      mini,
      M: { ...M },
      d: shown,
      range,
      px: pos.px,
      py: pos.py,
      cls,
      byScore,
      padj,
      pCut,
      brush: brush ? { ...brush } : null,
      drag: live && drag?.moved ? drag : null,
      hover: live ? (hover ? hover.i : rowIndex) : -1,
      selIndex,
      theme,
    };
  }

  function draw() {
    const cv = canvas;
    if (!cv || w <= 0 || h <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const ctx = cv.getContext('2d');
    if (ctx) drawVolcano(ctx, dpr, figure(volcanoTheme(cv), true));
  }

  /** The figure as it is now, to be drawn again at any scale (Pin: the PNG is drawn at the Views dpi, not resampled).
   *  Holds the data and the theme of this moment. */
  export function snapshot(): ((ctx: CanvasRenderingContext2D, scale: number) => void) | null {
    if (!canvas || w <= 0 || h <= 0) return null;
    const fig = figure(volcanoTheme(canvas), false);
    return (ctx, scale) => drawVolcano(ctx, scale, fig, true);
  }

  $effect(() => {
    void [shown, w, h, hover, selIndex, rowIndex, size, pos, cls, range, brush, drag, pCut];
    draw();
  });

  function nearest(e: PointerEvent) {
    const cv = canvas;
    if (!cv || !shown) return null;
    const r = cv.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const { px, py } = pos;
    const lim = (mini ? 6 : 8) ** 2;
    let best = -1;
    let bd = lim;
    for (let i = 0; i < px.length; i++) {
      const dx = px[i] - x;
      if (dx * dx > bd) continue;
      const dd = dx * dx + (py[i] - y) ** 2;
      if (dd < bd) {
        bd = dd;
        best = i;
      }
    }
    return best < 0 ? null : { i: best, x: px[best], y: py[best] };
  }

  const local = (e: PointerEvent | MouseEvent) => {
    const r = canvas!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  function down(e: PointerEvent) {
    if (e.button !== 0 || !shown) return;
    const { x, y } = local(e);
    drag = { x0: x, y0: y, x1: x, y1: y, moved: false };
    canvas!.setPointerCapture(e.pointerId);
  }

  function move(e: PointerEvent) {
    if (drag) {
      const { x, y } = local(e);
      drag.x1 = x;
      drag.y1 = y;
      if (!drag.moved && Math.hypot(x - drag.x0, y - drag.y0) >= DRAG_MIN) drag.moved = true;
      if (drag.moved) hover = null;
      return;
    }
    const hit = nearest(e);
    if (hit?.i !== hover?.i) {
      hover = hit;
      results.hoverGene = hit && shown ? shown.genes[hit.i] : null;
    }
  }

  function up() {
    const d = drag;
    drag = null;
    if (!d?.moved || !shown) return;
    dragged = true; // the click that follows is the end of the drag
    const pw = Math.max(10, w - M.l - M.r);
    const ph = Math.max(10, h - M.t - M.b);
    const { xmax, ymin, ymax } = range;
    // an edge on the frame reaches past it: points beyond the axis range sit on the frame and belong to the box
    const toX = (px: number) => (px <= M.l ? -Infinity : px >= M.l + pw ? Infinity : ((px - M.l) / pw) * 2 * xmax - xmax);
    const toY = (py: number) => (py >= M.t + ph ? -Infinity : py <= M.t ? Infinity : ymin + ((M.t + ph - py) / ph) * (ymax - ymin));
    const xa = toX(d.x0);
    const xb = toX(d.x1);
    const ya = toY(d.y0);
    const yb = toY(d.y1);
    onbrush({ x0: Math.min(xa, xb), x1: Math.max(xa, xb), y0: Math.min(ya, yb), y1: Math.max(ya, yb) });
  }

  function leave() {
    hover = null;
    if (results.hoverGene !== null) results.hoverGene = null;
  }

  function click(e: MouseEvent) {
    if (dragged) {
      dragged = false;
      return;
    }
    if (!hover || !shown) return;
    onpick(shown.genes[hover.i], e.ctrlKey || e.metaKey);
  }

  const tip = $derived.by(() => {
    if (!hover || !shown) return null;
    const i = hover.i;
    const flip = hover.x > w - 150;
    return {
      gene: shown.genes[i],
      lines: [`logFC ${fmtNum(shown.logfc[i])}`, shown.y_kind === 'score' ? `score ${fmtNum(shown.neglog10_padj[i])}` : `adj. p ${(10 ** -shown.neglog10_padj[i]).toExponential(1)}`],
      style: `${flip ? `right:${Math.round(w - hover.x + 12)}px` : `left:${Math.round(hover.x + 12)}px`};top:${Math.max(2, Math.round(hover.y - 12))}px`,
    };
  });

  const note = $derived(error || (shown && !shown.genes.length ? 'No points' : ''));
</script>

<div class="wrap" bind:this={wrap} aria-busy={loading}>
  <canvas
    bind:this={canvas}
    aria-label="Volcano plot, {fmtInt(shown?.genes.length ?? 0)} genes"
    class:pick={!!hover}
    class:dim={loading && !!shown}
    style="width:{w}px;height:{h}px"
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={() => (drag = null)}
    onpointerleave={leave}
    onclick={click}
  ></canvas>
  {#if tip}
    <div class="tip" role="tooltip" style={tip.style}>
      <strong>{tip.gene}</strong>
      {#each tip.lines as l (l)}<span>{l}</span>{/each}
    </div>
  {/if}
  {#if note}<p class="note" class:danger={!!error}>{note}</p>{/if}
</div>

<style>
  .wrap {
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 0;
    overflow: hidden;
  }
  canvas {
    display: block;
    touch-action: none;
  }
  canvas.pick {
    cursor: pointer;
  }
  canvas.dim {
    opacity: 0.6;
  }
  .tip {
    position: absolute;
    z-index: 3;
    pointer-events: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--sc-s-1) var(--sc-s-2);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-ink);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .tip strong {
    font-family: var(--sc-font-mono);
    font-weight: var(--sc-fw-semibold);
  }
  .note {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    text-align: center;
    pointer-events: none;
  }
  .note.danger {
    color: var(--sc-danger-ink);
  }
</style>
