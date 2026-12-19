<!-- Guided Pseudotime's fit preview (LayoutB.dc.html figure "Guided Pseudotime: fit preview"; HANDOFF "Previews"): small
     multiples, one panel per column of Fit on (up to 16), auto-fill columns (220 px minimum), 150 px high. Each: the
     column's name, "SNR 0.71" (relative to the best, 1.00), about 1,500 dots (the order against the column) and the
     101-point fit curve (2 px ink), tiny "0" and "1" under the plot's corners. Columns below the SNR slider's min SNR:
     faint dots and line, a "Not used" tag. Header: the summary ("9 of 16 components used · min SNR 0.30") with "Out of
     date", then "x: initial order 0–1 · y: component value" (a closed order: "· order wraps"). -->
<script lang="ts">
  import { componentName } from '../../state/plots.svelte';
  import { pseudotime } from '../../state/pseudotime.svelte';

  let { step }: { step: string } = $props();

  /** panels drawn at most */
  const MAX_PANELS = 16;
  /** the SVG box of a panel's plot */
  const W = 200;
  const H = 84;

  const fp = $derived(pseudotime.fitPreview(step));
  const dots = $derived.by(() => {
    const d = pseudotime.fitDots[step];
    return d && fp && d.rep === fp.data.rep ? d : null;
  });
  const wraps = $derived(dots?.periodic ?? false);

  const fmt = (v: number) => v.toFixed(1);

  const panels = $derived.by(() => {
    if (!fp) return [];
    const { data, minSnr } = fp;
    const m = Math.min(MAX_PANELS, data.columns.length);
    return Array.from({ length: m }, (_, k) => {
      const curve = data.curves.map((row) => row[k]);
      const vals: number[] = [];
      if (dots && k < dots.m) for (let i = 0; i < dots.shown; i++) vals.push(dots.values[i * dots.m + k]);
      // y range: the dots' 0.5–99.5 % (a few outliers don't flatten the curve) and the whole curve, padded 6 %
      const ys = vals.filter(Number.isFinite).sort((a, b) => a - b);
      const q = (p: number) => ys[Math.min(ys.length - 1, Math.max(0, Math.round(p * (ys.length - 1))))];
      let lo = ys.length ? q(0.005) : Infinity;
      let hi = ys.length ? q(0.995) : -Infinity;
      for (const v of curve) if (Number.isFinite(v)) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
      if (!(lo <= hi)) (lo = 0), (hi = 1);
      if (lo === hi) (lo -= 0.5), (hi += 0.5);
      const pad = (hi - lo) * 0.06;
      [lo, hi] = [lo - pad, hi + pad];
      const Y = (v: number) => Math.max(1, Math.min(H - 1, H - ((v - lo) / (hi - lo)) * H));
      let dp = '';
      if (dots && k < dots.m) {
        for (let i = 0; i < dots.shown; i++) {
          const v = dots.values[i * dots.m + k];
          const t = dots.t[i];
          if (Number.isFinite(v) && Number.isFinite(t)) dp += `M${fmt(t * W)} ${fmt(Y(v))}h0`;
        }
      }
      let cp = '';
      data.t.forEach((t, i) => {
        const v = curve[i];
        if (Number.isFinite(v) && Number.isFinite(t)) cp += `${cp ? 'L' : 'M'}${fmt(t * W)} ${fmt(Y(v))}`;
      });
      const snr = data.snr[k];
      const used = snr >= minSnr;
      const title = componentName(data.rep, k);
      return { title, snr: snr.toFixed(2), used, dots: dp, curve: cp, aria: `${title} · SNR ${snr.toFixed(2)}${used ? '' : ' · not used'}` };
    });
  });
</script>

<div class="fp">
  <strong class="title">Guided Pseudotime: fit preview</strong>
  {#if fp}
    <div class="head">
      <span>{fp.summary}</span>
      {#if fp.stale}<span class="tag">Out of date</span>{/if}
    </div>
    <span class="axis">x: initial order 0–1 · y: component value{wraps ? ' · order wraps' : ''}{fp.data.columns.length > MAX_PANELS ? ` · first ${MAX_PANELS} shown` : ''}</span>
    <div class="grid">
      {#each panels as p (p.title)}
        <div class="panel" class:off={!p.used}>
          <div class="ph">
            <strong class="mono">{p.title}</strong>
            <span>SNR {p.snr}</span>
          </div>
          <svg viewBox="0 0 {W} {H}" preserveAspectRatio="none" role="img" aria-label={p.aria}>
            <path class="dots" d={p.dots} fill="none" stroke-opacity="0.6" stroke-width="2" stroke-linecap="round" vector-effect="non-scaling-stroke"></path>
            <path class="line" d={p.curve} fill="none" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"></path>
          </svg>
          <div class="ticks" aria-hidden="true"><span>0</span><span>1</span></div>
          <div class="tagrow">
            {#if !p.used}<span class="tag">Not used</span>{/if}
          </div>
        </div>
      {/each}
    </div>
  {:else}
    <p class="gone">No preview yet</p>
  {/if}
</div>

<style>
  .fp {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3) var(--sc-s-3);
  }
  .title {
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
  }
  .head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
  }
  .axis {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: var(--sc-s-3);
    margin-top: var(--sc-s-1);
  }
  .panel {
    box-sizing: border-box;
    height: 150px;
    padding: var(--sc-s-2);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    background: var(--sc-surface);
    color: var(--sc-ink);
  }
  .panel.off {
    background: var(--sc-surface-2);
    color: var(--sc-muted);
  }
  .ph {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    font-variant-numeric: tabular-nums;
  }
  .mono {
    font-family: var(--sc-font-mono);
    font-weight: var(--sc-fw-medium);
  }
  svg {
    display: block;
    width: 100%;
    height: 74px;
    overflow: visible;
  }
  .dots {
    stroke: var(--sc-field);
  }
  .line {
    stroke: var(--sc-ink);
  }
  .panel.off .dots,
  .panel.off .line {
    stroke: var(--sc-plot-na);
  }
  .ticks {
    display: flex;
    justify-content: space-between;
    font-size: 10px;
    line-height: 10px;
    font-variant-numeric: tabular-nums;
    color: var(--sc-faint);
  }
  .tagrow {
    display: flex;
    align-items: center;
    height: 20px;
  }
  .tag {
    display: inline-flex;
    align-items: center;
    box-sizing: border-box;
    height: 20px;
    padding: 0 6px;
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-sm);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-muted);
    white-space: nowrap;
  }
  .gone {
    margin: auto;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
</style>
