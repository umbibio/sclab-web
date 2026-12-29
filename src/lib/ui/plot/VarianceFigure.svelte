<!-- PCA's "Plot variance ratio" (the notebook's plotly scatter of adata.uns["pca"]["variance_ratio"]): the explained
     variance ratio per component (dots, left axis) and its running total (line, right axis, 0–100 %), to judge how
     many components to keep. One canvas, device pixel ratio aware; redrawn on resize. `mark` (the PCA view's subset,
     1-based): those components in the accent color, the others muted. `small` (the view's 120 px): no axis titles. -->
<script lang="ts">
  import { readTheme } from '../../plot/colormaps';

  let { data, mark = null, small = false }: { data: { ratio: number[]; cumulative: number[] }; mark?: number[] | null; small?: boolean } = $props();

  let wrap = $state<HTMLDivElement>();
  let canvas = $state<HTMLCanvasElement>();
  let w = $state(0);
  let h = $state(0);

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

  /** a round step for about 5 ticks over 0..hi */
  const tickStep = (hi: number) => {
    const raw = hi / 5;
    const p = 10 ** Math.floor(Math.log10(raw));
    return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? raw;
  };

  $effect(() => {
    const cv = canvas;
    if (!cv || w <= 0 || h <= 0) return;
    const { ratio, cumulative } = data;
    const n = ratio.length;
    const marked = mark ? new Set(mark) : null;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const th = readTheme(cv);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!n) return;
    const fs = th.fsSm;
    const pad = small ? { l: fs + 28, r: fs + 28, t: 6, b: fs + 8 } : { l: fs * 2 + 40, r: fs * 2 + 36, t: 12, b: fs * 2 + 16 };
    const pw = w - pad.l - pad.r;
    const ph = h - pad.t - pad.b;
    if (pw < 20 || ph < 20) return;
    const hi = Math.max(...ratio.filter(Number.isFinite), 1e-9) * 1.08;
    const sx = (i: number) => pad.l + (n === 1 ? pw / 2 : (i / (n - 1)) * pw);
    const sy = (v: number) => pad.t + ph - (v / hi) * ph;
    const sc = (v: number) => pad.t + ph - v * ph;

    ctx.strokeStyle = th.frame;
    ctx.lineWidth = 1;
    ctx.strokeRect(pad.l + 0.5, pad.t + 0.5, pw - 1, ph - 1);
    // running total: a muted line on the right axis
    ctx.beginPath();
    cumulative.forEach((v, i) => (i ? ctx.lineTo(sx(i), sc(v)) : ctx.moveTo(sx(i), sc(v))));
    ctx.strokeStyle = th.muted;
    ctx.globalAlpha = 0.6;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.globalAlpha = 1;
    // ratio per component
    ctx.fillStyle = th.cat[0];
    const r = n > 100 ? 2 : 3;
    ratio.forEach((v, i) => {
      if (!Number.isFinite(v)) return;
      if (marked?.size) ctx.fillStyle = marked.has(i + 1) ? th.accent : th.na;
      ctx.beginPath();
      ctx.arc(sx(i), sy(v), r, 0, 2 * Math.PI);
      ctx.fill();
    });

    ctx.font = `${fs}px ${th.font}`;
    ctx.fillStyle = th.axis;
    // x: component numbers (PC1 is index 0)
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const xs = tickStep(n);
    const xt = [1, ...Array.from({ length: Math.floor(n / xs) }, (_, k) => Math.round((k + 1) * xs)).filter((c) => c > 1 && c <= n)];
    for (const c of xt) ctx.fillText(String(c), sx(c - 1), pad.t + ph + 4);
    if (!small) ctx.fillText('Component', pad.l + pw / 2, pad.t + ph + fs + 8);
    // left: ratio
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const ys = small ? hi / 1.08 / 2 : tickStep(hi);
    for (let v = 0; v <= hi + 1e-12; v += ys) ctx.fillText(`${+(v * 100).toPrecision(3)}%`, pad.l - 4, sy(v));
    // right: running total
    ctx.textAlign = 'left';
    for (const v of small ? [0, 0.5, 1] : [0, 0.25, 0.5, 0.75, 1]) ctx.fillText(`${v * 100}%`, pad.l + pw + 4, sc(v));
    if (small) return;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.translate(fs, pad.t + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText('Variance ratio', 0, 0);
    ctx.restore();
    ctx.save();
    ctx.textAlign = 'center';
    ctx.translate(w - fs, pad.t + ph / 2);
    ctx.rotate(Math.PI / 2);
    ctx.fillText('Total', 0, 0);
    ctx.restore();
  });
</script>

<div class="var" bind:this={wrap}>
  <canvas bind:this={canvas} style="width:{w}px;height:{h}px" aria-label="PCA · variance ratio"></canvas>
</div>

<style>
  .var {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
  }
  canvas {
    position: absolute;
    inset: 0;
    display: block;
  }
</style>
