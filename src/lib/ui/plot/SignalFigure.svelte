<!-- Guided Pseudotime's Plot signal (the notebook's "signal plot"; LayoutB figure "Guided Pseudotime: signal per
     component"): a panel per component of "Use representation" (at most 16), its cells along the drawn path (x, 0–1)
     and the curve the fit draws through them. Components at or above the SNR cut-off are drawn in color, the others
     grey. One canvas, device pixel ratio aware; redrawn on resize. -->
<script lang="ts">
  import type { PseudotimeSignal } from '../../backend';
  import { readTheme } from '../../plot/colormaps';
  import { fmtInt } from '../../state/clock.svelte';
  import { basisName } from '../../state/plots.svelte';

  let { data }: { data: PseudotimeSignal } = $props();

  let wrap = $state<HTMLDivElement>();
  let canvas = $state<HTMLCanvasElement>();
  let w = $state(0);
  let h = $state(0);

  const cols = $derived(Math.ceil(Math.sqrt(data.dims.length)) || 1);
  const rows = $derived(Math.ceil(data.dims.length / cols) || 1);
  const caption = $derived(
    [
      `${basisName(data.use_rep)} along the path`,
      `${fmtInt(data.n_cells)} cells${data.shown < data.n_cells ? ` · ${fmtInt(data.shown)} drawn` : ''}`,
      `SNR cut-off ${data.min_snr}`,
      data.periodic ? 'closed path' : '',
    ]
      .filter(Boolean)
      .join(' · '),
  );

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
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const th = readTheme(cv);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const fs = th.fsSm;
    const gap = 12;
    const cw = (w - gap * (cols - 1)) / cols;
    const ch = (h - gap * (rows - 1) - fs - 6) / rows;
    const pad = { l: 6, r: 6, t: fs + 8, b: 6 };
    ctx.font = `${fs}px ${th.font}`;
    ctx.textBaseline = 'alphabetic';
    d.dims.forEach((dim, k) => {
      const x0 = (k % cols) * (cw + gap);
      const y0 = Math.floor(k / cols) * (ch + gap);
      const pw = cw - pad.l - pad.r;
      const ph = ch - pad.t - pad.b;
      if (pw < 10 || ph < 10) return;
      let lo = Infinity;
      let hi = -Infinity;
      for (const v of dim.values) if (Number.isFinite(v)) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
      for (const v of dim.curve) if (Number.isFinite(v)) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
      if (!(lo <= hi)) (lo = 0), (hi = 1);
      if (lo === hi) (lo -= 0.5), (hi += 0.5);
      const sx = (t: number) => x0 + pad.l + t * pw;
      const sy = (v: number) => y0 + pad.t + ph - ((v - lo) / (hi - lo)) * ph;
      const pass = dim.snr >= d.min_snr;
      ctx.fillStyle = th.ink;
      ctx.fillText(`${dim.name} · SNR ${dim.snr.toFixed(2)}`, x0 + pad.l, y0 + fs);
      ctx.strokeStyle = th.frame;
      ctx.lineWidth = 1;
      ctx.strokeRect(x0 + pad.l + 0.5, y0 + pad.t + 0.5, pw - 1, ph - 1);
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0 + pad.l, y0 + pad.t, pw, ph);
      ctx.clip();
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = pass ? th.cat[0] : th.na;
      for (let i = 0; i < d.t.length; i++) {
        const v = dim.values[i];
        if (!Number.isFinite(v)) continue;
        ctx.fillRect(sx(d.t[i]) - 1.25, sy(v) - 1.25, 2.5, 2.5);
      }
      ctx.globalAlpha = 1;
      ctx.beginPath();
      d.t_curve.forEach((t, i) => (i ? ctx.lineTo(sx(t), sy(dim.curve[i])) : ctx.moveTo(sx(t), sy(dim.curve[i]))));
      ctx.strokeStyle = pass ? th.overlay : th.muted;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    });
    ctx.fillStyle = th.axis;
    ctx.textAlign = 'center';
    ctx.fillText('Position along the path (0–1)', w / 2, h - 2);
    ctx.textAlign = 'start';
  });
</script>

<div class="sig">
  <p class="cap">{caption}</p>
  <div class="body" bind:this={wrap}>
    <canvas bind:this={canvas} style="width:{w}px;height:{h}px" aria-label="Signal per component along the path · {caption}"></canvas>
  </div>
</div>

<style>
  .sig {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3) var(--sc-s-3);
  }
  .cap {
    flex: 0 0 auto;
    margin: 0;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .body {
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
