<!-- Guided Pseudotime's Start plot (the notebook's "Plot start"; sclab.tools.cellflow.estimate_start): its cells
     (x: the pseudotime as computed, 0–1; y: log1p total counts), the smoothed curve, and a vertical marker where the
     pseudotime starts (the drop found, or Manual's Offset). Compact: inline in the step panel, no axes; else the plot
     tab's figure with its axes. One canvas, device pixel ratio aware; redrawn on resize. -->
<script lang="ts">
  import type { PseudotimeStart } from '../../backend';
  import { readTheme } from '../../plot/colormaps';

  let { data, marker, compact = false }: { data: PseudotimeStart; marker: number | null; compact?: boolean } = $props();

  let wrap = $state<HTMLDivElement>();
  let canvas = $state<HTMLCanvasElement>();
  let w = $state(0);
  let h = $state(0);

  /** y range: the cells' 0.5–99.5 % (a few outliers don't flatten the curve) and the whole curve, padded 5 % */
  const yRange = $derived.by((): [number, number] => {
    const ys = data.y.filter(Number.isFinite).sort((a, b) => a - b);
    const q = (p: number) => (ys.length ? ys[Math.min(ys.length - 1, Math.max(0, Math.round(p * (ys.length - 1))))] : NaN);
    let lo = q(0.005);
    let hi = q(0.995);
    for (const v of data.curve) if (Number.isFinite(v)) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
    if (!(lo <= hi)) (lo = 0), (hi = 1);
    if (lo === hi) (lo -= 0.5), (hi += 0.5);
    const pad = (hi - lo) * 0.05;
    return [lo - pad, hi + pad];
  });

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

  $effect(() => {
    const cv = canvas;
    if (!cv || w <= 0 || h <= 0) return;
    const d = data;
    const [lo, hi] = yRange;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const th = readTheme(cv);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const fs = th.fsSm;
    const pad = compact ? { l: 1, r: 1, t: 1, b: 1 } : { l: fs * 2 + 28, r: 8, t: 8, b: fs * 2 + 12 };
    const pw = w - pad.l - pad.r;
    const ph = h - pad.t - pad.b;
    if (pw < 10 || ph < 10) return;
    const sx = (t: number) => pad.l + t * pw;
    const sy = (v: number) => pad.t + ph - ((v - lo) / (hi - lo)) * ph;
    ctx.strokeStyle = th.frame;
    ctx.lineWidth = 1;
    ctx.strokeRect(pad.l + 0.5, pad.t + 0.5, pw - 1, ph - 1);
    ctx.save();
    ctx.beginPath();
    ctx.rect(pad.l, pad.t, pw, ph);
    ctx.clip();
    const r = compact ? 1 : 1.5;
    ctx.globalAlpha = 0.6;
    ctx.fillStyle = th.na;
    for (let i = 0; i < d.t.length; i++) {
      const v = d.y[i];
      if (!Number.isFinite(v) || !Number.isFinite(d.t[i])) continue;
      ctx.fillRect(sx(d.t[i]) - r, sy(v) - r, 2 * r, 2 * r);
    }
    ctx.globalAlpha = 1;
    ctx.beginPath();
    d.t_curve.forEach((t, i) => (i ? ctx.lineTo(sx(t), sy(d.curve[i])) : ctx.moveTo(sx(t), sy(d.curve[i]))));
    ctx.strokeStyle = th.cat[0];
    ctx.lineWidth = compact ? 1.5 : 2;
    ctx.stroke();
    if (marker != null && Number.isFinite(marker)) {
      const x = Math.round(sx(marker)) + 0.5;
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = th.overlay;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, pad.t);
      ctx.lineTo(x, pad.t + ph);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
    if (compact) return;
    // axes: 0, 0.5, 1 along the pseudotime; the y range's ends
    ctx.font = `${fs}px ${th.font}`;
    ctx.fillStyle = th.axis;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const t of [0, 0.5, 1]) ctx.fillText(String(t), Math.min(w - fs, Math.max(fs, sx(t))), pad.t + ph + 4);
    ctx.fillText(d.key, pad.l + pw / 2, pad.t + ph + fs + 8);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const v of [lo, hi]) ctx.fillText(v.toFixed(1), pad.l - 4, sy(v));
    ctx.save();
    ctx.translate(fs, pad.t + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.fillText('log1p total counts', 0, 0);
    ctx.restore();
  });
</script>

<div class="start" class:compact bind:this={wrap}>
  <canvas bind:this={canvas} style="width:{w}px;height:{h}px" aria-label="Pseudotime · start"></canvas>
</div>

<style>
  .start {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
  }
  .start.compact {
    flex: 0 0 auto;
    height: 120px;
  }
  canvas {
    position: absolute;
    inset: 0;
    display: block;
  }
</style>
