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

  const LFC_CUT = 1;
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

  const niceStep = (max: number, n: number) => {
    const raw = max / n;
    const pow = 10 ** Math.floor(Math.log10(raw));
    const f = raw / pow;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
  };

  const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
  const minus = (n: number) => String(n).replace('-', '−');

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

  function draw() {
    const cv = canvas;
    const d = shown;
    if (!cv || w <= 0 || h <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const css = getComputedStyle(cv);
    const v = (name: string) => css.getPropertyValue(name).trim();
    const C = { frame: v('--sc-plot-frame'), axis: v('--sc-plot-axis'), na: v('--sc-plot-na'), up: v('--sc-de-up'), down: v('--sc-de-down'), ink: v('--sc-overlay'), halo: v('--sc-overlay-halo') };
    const font = css.fontFamily;
    const mono = v('--sc-font-mono');
    const pw = Math.max(10, w - M.l - M.r);
    const ph = Math.max(10, h - M.t - M.b);
    const { xmax, ymin, ymax } = range;
    const X = (x: number) => M.l + ((clamp(x, -xmax, xmax) + xmax) / (2 * xmax)) * pw;
    const Y = (y: number) => M.t + ph - ((clamp(y, ymin, ymax) - ymin) / (ymax - ymin)) * ph;

    ctx.font = `12px ${font}`;
    ctx.lineWidth = 1;
    ctx.strokeStyle = C.frame;
    ctx.strokeRect(M.l + 0.5, M.t + 0.5, pw - 1, ph - 1);
    ctx.fillStyle = C.axis;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const xs = mini ? Math.max(1, niceStep(xmax * 2, 4)) : Math.max(1, niceStep(xmax * 2, 8));
    for (let t = Math.ceil(-xmax / xs) * xs; t <= xmax; t += xs) {
      if (t === -xmax) continue; // on the frame's corner, it would touch the y-axis labels
      ctx.fillText(minus(t), X(t), M.t + ph + 3);
    }
    const ys = niceStep(ymax - ymin, mini ? 2 : 5);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let t = Math.ceil(ymin / ys) * ys; t <= ymax; t += ys) ctx.fillText(minus(Math.round(t * 10) / 10), M.l - 4, Y(t));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('logFC', M.l + pw / 2, h - 1);
    ctx.save();
    ctx.translate(12, M.t + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textBaseline = 'middle';
    ctx.fillText(byScore ? 'Score' : '−log10 adj. p', 0, 0);
    ctx.restore();

    // thresholds
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = C.frame;
    ctx.beginPath();
    for (const x of [-LFC_CUT, LFC_CUT]) {
      if (x > -xmax && x < xmax) {
        ctx.moveTo(Math.round(X(x)) + 0.5, M.t);
        ctx.lineTo(Math.round(X(x)) + 0.5, M.t + ph);
      }
    }
    if (!byScore && padj !== null && pCut < ymax) {
      ctx.moveTo(M.l, Math.round(Y(pCut)) + 0.5);
      ctx.lineTo(M.l + pw, Math.round(Y(pCut)) + 0.5);
    }
    ctx.stroke();
    ctx.restore();
    if (!d) return;

    const { px, py } = pos;
    const n = d.genes.length;
    const r0 = mini ? 1.4 : 2.1;
    const r1 = mini ? 1.8 : 2.8;
    const pass = (want: number, color: string, r: number, alpha: number) => {
      ctx.fillStyle = color;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      for (let j = 0; j < n; j++) {
        if (cls[j] === want) {
          ctx.moveTo(px[j] + r, py[j]);
          ctx.arc(px[j], py[j], r, 0, 6.2832);
        }
      }
      ctx.fill();
      ctx.globalAlpha = 1;
    };
    pass(0, C.na, r0, 0.8);
    pass(-1, C.down, r1, 0.9);
    pass(1, C.up, r1, 0.9);

    const ring = (x: number, y: number, r: number, wd: number) => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 6.2832);
      ctx.strokeStyle = C.halo;
      ctx.lineWidth = wd + 4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 6.2832);
      ctx.strokeStyle = C.ink;
      ctx.lineWidth = wd;
      ctx.stroke();
      ctx.lineWidth = 1;
    };

    // the box (under the labels, which carry their own halo)
    const rect = (x0: number, y0: number, x1: number, y1: number) => {
      const a = Math.min(x0, x1);
      const b = Math.min(y0, y1);
      ctx.strokeStyle = C.halo;
      ctx.lineWidth = 5.5;
      ctx.strokeRect(a, b, Math.abs(x1 - x0), Math.abs(y1 - y0));
      ctx.strokeStyle = C.ink;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(a, b, Math.abs(x1 - x0), Math.abs(y1 - y0));
      ctx.lineWidth = 1;
    };
    if (brush) rect(X(brush.x0), Y(brush.y0), X(brush.x1), Y(brush.y1));
    if (drag?.moved) rect(drag.x0, drag.y0, drag.x1, drag.y1);

    // full: the 10 most significant genes, labeled with leader lines (ink on a white halo)
    if (!mini) {
      const top: number[] = [];
      for (let i = 0; i < n; i++) if (cls[i]) top.push(i);
      top.sort((a, b) => (byScore ? Math.abs(d.neglog10_padj[b]) - Math.abs(d.neglog10_padj[a]) : d.neglog10_padj[b] - d.neglog10_padj[a]));
      ctx.font = `600 12px ${mono}`;
      ctx.textBaseline = 'middle';
      const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
      const offs: number[][] = [];
      for (const ox of [14, 28, 44, 62, 82, 104]) for (const oy of [0, -12, 12, -24, 24, -38, 38, -54, 54]) offs.push([ox, oy]);
      let labeled = 0;
      for (const j of top.slice(0, 60)) {
        if (labeled >= 10) break;
        const tw = ctx.measureText(d.genes[j]).width;
        let best: { lx: number; ly: number; dir: number; box: (typeof placed)[number] } | null = null;
        const first = d.logfc[j] >= 0 ? 1 : -1;
        search: for (const [ox, oy] of offs) {
          for (const dir of [first, -first]) {
            const lx = px[j] + dir * ox;
            const ly = py[j] + oy;
            const box = { x0: dir > 0 ? lx : lx - tw, x1: dir > 0 ? lx + tw : lx, y0: ly - 8, y1: ly + 8 };
            if (box.x0 < M.l + 2 || box.x1 > M.l + pw - 2 || box.y0 < M.t + 2 || box.y1 > M.t + ph - 2) continue;
            if (placed.some((p) => box.x0 < p.x1 + 6 && box.x1 > p.x0 - 6 && box.y0 < p.y1 + 3 && box.y1 > p.y0 - 3)) continue;
            // keep clear of the other points' labels' neighbours only by box; a leader line joins label and point
            best = { lx, ly, dir, box };
            break search;
          }
        }
        if (!best) continue;
        labeled++;
        placed.push(best.box);
        const dir = best.dir;
        ctx.strokeStyle = C.axis;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px[j] + dir * (r1 + 1), py[j]);
        ctx.lineTo(best.lx - dir * 2, best.ly);
        ctx.stroke();
        ctx.textAlign = dir > 0 ? 'left' : 'right';
        ctx.strokeStyle = C.halo;
        ctx.lineWidth = 3;
        ctx.lineJoin = 'round';
        ctx.strokeText(d.genes[j], best.lx, best.ly);
        ctx.fillStyle = C.ink;
        ctx.fillText(d.genes[j], best.lx, best.ly);
        ctx.lineWidth = 1;
      }
    }

    // hovered point (here, or the table's row): enlarged with a thin ring; selected gene: ink ring on a white halo
    const hv = hover ? hover.i : rowIndex;
    if (hv >= 0) {
      ctx.fillStyle = cls[hv] > 0 ? C.up : cls[hv] < 0 ? C.down : C.na;
      ctx.beginPath();
      ctx.arc(px[hv], py[hv], r1 + 2, 0, 6.2832);
      ctx.fill();
      ring(px[hv], py[hv], r1 + 2.5, 1);
    }
    if (selIndex >= 0) ring(px[selIndex], py[selIndex], mini ? 5 : 7, 1.5);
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
