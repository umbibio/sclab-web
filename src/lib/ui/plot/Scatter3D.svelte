<!-- The cell scatter in 3D (WebGL2, see plot/gl3d.ts): the same encoded colors as Scatter, an orbit camera (drag turns,
     shift- or right-drag pans, the wheel or a pinch zooms, double-click frames the data again), the hover tooltip and
     an axis gizmo in the corner. Without WebGL2 a quiet message instead. Not used by the app yet. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { readTheme, type PlotTheme } from '../../plot/colormaps';
  import type { Encoded } from '../../plot/encode';
  import { Scatter3D, styleOf, webgl2Available, type CameraState } from '../../plot/gl3d';
  import { autoMarkerSize } from '../../plot/render';

  let {
    x,
    y,
    z,
    enc,
    labels = ['', '', ''],
    markerSize = 1,
    aspect = 'equal',
    hover: hoverOn = true,
    viewKey,
    label,
    valueName = '',
    spin = 0,
    onhover,
    oncamera,
    onframe,
  }: {
    x: Float32Array;
    y: Float32Array;
    z: Float32Array;
    enc: Encoded;
    /** names of the x, y, z axes on the gizmo (UMAP1/2/3, PC1/2/3) */
    labels?: [string, string, string];
    /** multiplier of the automatic marker size */
    markerSize?: number;
    /** 'equal': one scale for all axes (true shapes); 'cube': each axis stretched to the box */
    aspect?: 'equal' | 'cube';
    hover?: boolean;
    /** a new value frames the new data (the camera glides there); the same value keeps the camera */
    viewKey: string;
    /** aria label */
    label: string;
    /** what the tooltip names the value by (gene or column); '' = no tooltip */
    valueName?: string;
    /** auto-rotation, rad/s */
    spin?: number;
    /** the cell under the pointer, -1 when none; `at`: its position in CSS px */
    onhover?: (index: number, at: { x: number; y: number } | null) => void;
    /** the camera moved (to save views) */
    oncamera?: (c: CameraState) => void;
    /** a frame was drawn, `dt` ms after the previous (a readout while spinning) */
    onframe?: (dt: number) => void;
  } = $props();

  const supported = typeof document === 'undefined' ? true : webgl2Available();
  /** set when the context can't be made after all (a failed shader, no contexts left) */
  let failed = $state(false);

  let wrap = $state<HTMLDivElement>();
  let cv = $state<HTMLCanvasElement>();
  let ov = $state<HTMLCanvasElement>();
  let w = $state(0);
  let h = $state(0);
  let dpr = $state(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);
  /** bumped when the theme may have changed */
  let themeTick = $state(0);
  let theme = $state.raw<PlotTheme | null>(null);
  let r = $state.raw<Scatter3D | null>(null);
  let hoverI = $state(-1);
  let hoverAt = $state<{ x: number; y: number } | null>(null);

  // size, pixel ratio and theme: as in Scatter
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
    let mq: MediaQueryList | null = null;
    const onDpr = () => {
      dpr = window.devicePixelRatio || 1;
      watchDpr();
    };
    const watchDpr = () => {
      mq?.removeEventListener('change', onDpr);
      mq = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      mq.addEventListener('change', onDpr);
    };
    watchDpr();
    const bump = () => themeTick++;
    const mo = new MutationObserver(bump);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    mo.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    const scheme = matchMedia('(prefers-color-scheme: dark)');
    scheme.addEventListener('change', bump);
    return () => {
      ro.disconnect();
      mo.disconnect();
      mq?.removeEventListener('change', onDpr);
      scheme.removeEventListener('change', bump);
    };
  });

  $effect(() => {
    void themeTick;
    if (cv) theme = readTheme(cv);
  });

  // the renderer lives with its canvases
  $effect(() => {
    if (!cv || !ov) return;
    let g: Scatter3D;
    try {
      g = new Scatter3D({
        canvas: cv,
        overlay: ov,
        onhover: (i, at) => {
          hoverI = i;
          hoverAt = at;
          onhover?.(i, at);
        },
        oncamera: (c) => oncamera?.(c),
        onframe: (dt) => onframe?.(dt),
      });
    } catch {
      failed = true;
      return;
    }
    r = g;
    return () => {
      g.destroy();
      r = null;
    };
  });

  $effect(() => {
    if (r && w > 0 && h > 0) r.resize(w, h, dpr);
  });

  // positions: normalized and uploaded only when they change
  let lastKey: string | undefined;
  $effect(() => {
    const [X, Y, Z, A] = [x, y, z, aspect];
    if (!r) return;
    const key = untrack(() => viewKey);
    r.setPoints(X, Y, Z, { aspect: A, fit: key !== lastKey ? 'ease' : 'keep' });
    lastKey = key;
  });

  // colors: only the style buffer is uploaded (x is read so new positions get their colors again)
  $effect(() => {
    void x;
    if (r && theme) {
      const s = styleOf(enc, theme);
      r.setColors(s.rgba, s.size, s.behind);
    }
  });

  const diameter = $derived(autoMarkerSize(enc.n, Math.max(w, 1), Math.max(h, 1)) * markerSize);
  $effect(() => {
    if (r && theme) r.setStyle({ size: diameter, theme, labels, cue: 0.4 });
  });

  $effect(() => {
    if (r) r.hoverEnabled = hoverOn;
  });

  $effect(() => {
    r?.setSpin(spin);
  });

  /** Frame the data again from the default angle (double-click does the same). */
  export function resetView() {
    r?.reset(true);
  }

  export function camera(): CameraState | null {
    return r?.getCamera() ?? null;
  }

  /** ms of the last hover pick (the CPU projection of all points) */
  export function pickMs(): number {
    return r?.lastPickMs ?? 0;
  }

  export function setCamera(c: CameraState, animate = false) {
    r?.setCamera(c, animate);
  }

  const tip = $derived.by(() => {
    if (hoverI < 0 || !hoverAt || !valueName || !hoverOn) return null;
    const flip = hoverAt.x > w - 160;
    return {
      value: enc.valueText(hoverI),
      style: `${flip ? `right:${Math.round(w - hoverAt.x + 12)}px` : `left:${Math.round(hoverAt.x + 12)}px`};top:${Math.max(2, Math.round(hoverAt.y - 12))}px`,
    };
  });
</script>

<div class="wrap" bind:this={wrap}>
  {#if supported && !failed}
    <canvas bind:this={cv} aria-label={label} style="width:{w}px;height:{h}px"></canvas>
    <canvas bind:this={ov} class="overlay" aria-hidden="true" style="width:{w}px;height:{h}px"></canvas>
    {#if tip}
      <div class="tip" role="tooltip" style={tip.style}>
        <span class="name">{valueName}</span>
        <strong>{tip.value}</strong>
      </div>
    {/if}
  {:else}
    <p class="none">3D needs WebGL2</p>
  {/if}
</div>

<style>
  .wrap {
    position: absolute;
    inset: 0;
    overflow: hidden;
  }
  canvas {
    position: absolute;
    left: 0;
    top: 0;
    display: block;
    touch-action: none;
    cursor: grab;
  }
  canvas:active {
    cursor: grabbing;
  }
  .overlay {
    pointer-events: none;
  }
  .none {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .tip {
    position: absolute;
    z-index: 3;
    pointer-events: none;
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-2);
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
  .name {
    font-family: var(--sc-font-mono);
    color: var(--sc-muted);
  }
  .tip strong {
    font-weight: var(--sc-fw-semibold);
  }
</style>
