<!-- Dev-only page of bench/scatter3d.html: synthetic cells (a noisy torus and three gaussian blobs) in Scatter3D. -->
<script lang="ts">
  import type { PlotColor } from '../src/lib/backend';
  import { encode } from '../src/lib/plot/encode';
  import Scatter3D from '../src/lib/ui/plot/Scatter3D.svelte';

  type Mode = 'category' | 'value' | 'value-na' | 'highlight';

  let n = $state(200_000);
  let mode = $state<Mode>('category');
  let outliers = $state(false);
  let nanPos = $state(false);
  let cube = $state(false);
  let spin = $state(false);
  let seed = $state(1);

  /** a seeded generator (mulberry32), so every run of a size draws the same cells */
  function rng(s: number) {
    return () => {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const RINGS = 6;
  const BLOBS: [number, number, number][] = [
    [7, 0, 0],
    [-5, 5, 2],
    [-5, -5, -2],
  ];

  /** 70% on a torus (6 arcs = categories 0–5), 10% each in a blob (6–8); `value` runs along the torus, from the blob center */
  function make(count: number, withOutliers: boolean, withNaN: boolean, s: number) {
    const rnd = rng(s * 7919 + count);
    const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
    const x = new Float32Array(count);
    const y = new Float32Array(count);
    const z = new Float32Array(count);
    const code = new Uint8Array(count);
    const value = new Float32Array(count);
    const nTorus = Math.floor(count * 0.7);
    for (let i = 0; i < count; i++) {
      if (i < nTorus) {
        const u = rnd() * 2 * Math.PI;
        const v = rnd() * 2 * Math.PI;
        const R = 3 + Math.cos(v);
        x[i] = R * Math.cos(u) + 0.12 * gauss();
        y[i] = R * Math.sin(u) + 0.12 * gauss();
        z[i] = Math.sin(v) + 0.12 * gauss();
        code[i] = Math.min(RINGS - 1, Math.floor((u / (2 * Math.PI)) * RINGS));
        value[i] = u / (2 * Math.PI);
      } else {
        const b = (i - nTorus) % 3;
        const [cx, cy, cz] = BLOBS[b];
        const dx = 0.8 * gauss();
        const dy = 0.8 * gauss();
        const dz = 0.8 * gauss();
        x[i] = cx + dx;
        y[i] = cy + dy;
        z[i] = cz + dz;
        code[i] = RINGS + b;
        value[i] = Math.min(1, Math.hypot(dx, dy, dz) / 2.5);
      }
    }
    if (withOutliers) {
      // 0.2% far away: the robust bounds must not let them shrink the rest
      for (let k = 0; k < Math.max(3, Math.floor(count * 0.002)); k++) {
        const i = Math.floor(rnd() * count);
        x[i] = (rnd() - 0.5) * 200;
        y[i] = (rnd() - 0.5) * 200;
        z[i] = (rnd() - 0.5) * 200;
      }
    }
    if (withNaN) for (let k = 0; k < Math.floor(count * 0.01); k++) x[Math.floor(rnd() * count)] = NaN;
    return { x, y, z, code, value };
  }

  // the generation time rides along with the data: state can't be written inside a $derived
  const gen = $derived.by(() => {
    const t0 = performance.now();
    const d = make(n, outliers, nanPos, seed);
    return { d, ms: performance.now() - t0 };
  });
  const data = $derived(gen.d);
  const genMs = $derived(gen.ms);

  const names = ['ring 1', 'ring 2', 'ring 3', 'ring 4', 'ring 5', 'ring 6', 'blob A', 'blob B', 'blob C'];

  const color = $derived.by((): PlotColor => {
    if (mode === 'category' || mode === 'highlight') {
      const counts = names.map(() => 0);
      for (const c of data.code) counts[c]++;
      return { kind: 'categorical', codes: data.code, categories: names, counts, na_code: 255, n_na: 0, column: 'group' };
    }
    const values = Float32Array.from(data.value);
    let nNaN = 0;
    if (mode === 'value-na') {
      for (let i = 0; i < values.length; i += 20) {
        values[i] = NaN;
        nNaN++;
      }
    }
    return { kind: 'numeric', values, range: [0, 1], n_nan: nNaN, column: 'pseudotime' };
  });

  const enc = $derived(encode(n, color, { highlight: mode === 'highlight' ? [6, 7, 8] : [], colorscale: 'viridis', emphasize: false, gene: false }));

  // readouts
  let fps = $state(0);
  let frameMs = $state(0);
  let times: number[] = [];
  function onframe(dt: number) {
    if (!dt) return;
    times.push(dt);
    if (times.length > 40) times.shift();
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    frameMs = avg;
    fps = 1000 / avg;
  }
  $effect(() => {
    void spin;
    times = [];
    if (!spin) fps = frameMs = 0;
  });

  let plot = $state<ReturnType<typeof Scatter3D>>();
  let hovered = $state(-1);
  let pickMs = $state(0);
  let cam = $state('');
</script>

<div class="page">
  <div class="bar">
    <label>
      cells
      <select bind:value={n}>
        <option value={50_000}>50k</option>
        <option value={200_000}>200k</option>
        <option value={500_000}>500k</option>
      </select>
    </label>
    <label>
      color
      <select bind:value={mode}>
        <option value="category">category</option>
        <option value="highlight">category · highlight blobs</option>
        <option value="value">continuous</option>
        <option value="value-na">continuous · 5% NA</option>
      </select>
    </label>
    <label><input type="checkbox" bind:checked={outliers} /> outliers</label>
    <label><input type="checkbox" bind:checked={nanPos} /> NaN positions</label>
    <label><input type="checkbox" bind:checked={cube} /> stretch to cube</label>
    <label><input type="checkbox" bind:checked={spin} /> spin</label>
    <button type="button" onclick={() => seed++}>new data</button>
    <button type="button" onclick={() => plot?.resetView()}>reset view</button>
    <span class="out">
      {n.toLocaleString('en-US')} cells · gen {genMs.toFixed(0)} ms
      {#if spin}· {fps.toFixed(0)} fps · {frameMs.toFixed(1)} ms/frame{/if}
      · hover {hovered >= 0 ? `${hovered} (${enc.valueText(hovered)})` : 'none'} · pick {pickMs.toFixed(1)} ms
    </span>
  </div>
  <div class="plot">
    <Scatter3D
      bind:this={plot}
      x={data.x}
      y={data.y}
      z={data.z}
      {enc}
      labels={['UMAP1', 'UMAP2', 'UMAP3']}
      aspect={cube ? 'cube' : 'equal'}
      viewKey={`${n}|${outliers}|${seed}|${cube}`}
      label="Synthetic 3D scatter"
      valueName="value"
      {spin}
      {onframe}
      onhover={(i) => {
        hovered = i;
        pickMs = plot?.pickMs() ?? 0;
      }}
      oncamera={(c) => (cam = `yaw ${c.yaw.toFixed(2)} · pitch ${c.pitch.toFixed(2)} · dist ${c.dist.toFixed(2)}`)}
    />
  </div>
  <div class="foot">drag orbits · shift or right drag pans · wheel zooms · double-click resets · {cam}</div>
</div>

<style>
  .page {
    min-width: 0;
    display: flex;
    flex-direction: column;
    height: 100%;
    background: var(--sc-surface);
    color: var(--sc-ink);
    font-family: var(--sc-font-ui);
    font-size: var(--sc-fs-sm);
  }
  .bar {
    display: flex;
    flex-wrap: wrap; /* the controls wrap, so the page (and the plot) can get narrower than them */
    align-items: center;
    gap: 14px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--sc-line);
  }
  .out {
    margin-left: auto;
    font-family: var(--sc-font-mono);
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
  }
  .plot {
    position: relative;
    flex: 1;
    min-height: 0;
    background: var(--sc-plot-bg);
  }
  .foot {
    padding: 6px 12px;
    border-top: 1px solid var(--sc-line);
    color: var(--sc-muted);
    font-family: var(--sc-font-mono);
  }
</style>
