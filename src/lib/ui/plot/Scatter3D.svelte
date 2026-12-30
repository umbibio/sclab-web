<!-- The cell scatter in 3D (WebGL2, see plot/gl3d.ts): the same encoded colors as Scatter, an orbit camera (drag turns,
     shift- or right-drag pans, middle-drag, the wheel or a pinch zooms (no Mod+drag zoom), double-click frames the data again), the hover tooltip and
     an axis gizmo in the corner. Without WebGL2 a quiet message instead. `memo` keeps the camera while the tab is
     hidden (and brings a pinned view's): null while it shows the framing of the data.
     Opt-in, for the embed (SPEC §2.11; the app leaves them out): `gestures` (its wheel and touch rules), `home` (its
     starting camera), `keepZoom` (a resize keeps the zoom), `touchAction`, `onlost`, `onfail` (also when WebGL2 is
     missing at mount), `intro` (a turn onto the starting camera when the points are first set), `dotSize` and `still`
     (no glides). Dots: the 2D base size for the cells and the area (autoMarkerSize × markerSize), the gene's size
     bucket, then a mild depth cue (0.8–1.2×, camera3d depthScale; none for NA and a gene's zeros, which keep the 2D
     grey unfaded), at least 2.5 px; a zoom doesn't grow them. Zoom 1 frames the data at 85% of the short side
     (camera3d fitDist; `fitAngles` opts in to other reference angles). -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { readTheme, type PlotTheme } from '../../plot/colormaps';
  import type { Encoded } from '../../plot/encode';
  import { Scatter3D, styleOf, webgl2Available, type CameraState, type Gestures } from '../../plot/gl3d';
  import { plotDrawn } from '../../plot/firstDraw';
  import { autoMarkerSize } from '../../plot/render';
  import { ZOOM_PENDING } from '../../plot/zoomPending';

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
    dim = false,
    memo,
    catLabels = [],
    onhover,
    oncamera,
    onframe,
    gestures,
    home,
    keepZoom = false,
    touchAction,
    onlost,
    onfail,
    intro,
    dotSize,
    still,
    fitAngles,
    right = 0,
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
    dim?: boolean;
    /** where the camera outlives this component: `camKey` the viewKey it belongs to (ZOOM_PENDING: the next data) */
    memo?: { camKey: string; cam: unknown };
    /** "Labels on plot": the categories' names at their medians (data units, with z), floating */
    catLabels?: { k: number; text: string; count: number; x: number; y: number; z?: number; dim?: boolean }[];
    /** the cell under the pointer, -1 when none; `at`: its position in CSS px */
    onhover?: (index: number, at: { x: number; y: number } | null) => void;
    /** the camera moved (to save views); `home`: it shows the home view (not moved, or reset) */
    oncamera?: (c: CameraState, home: boolean) => void;
    /** a frame was drawn, `dt` ms after the previous (a readout while spinning) */
    onframe?: (dt: number) => void;
    /** opt-in: input rules other than the app's (gl3d Gestures) */
    gestures?: Gestures;
    /** opt-in: the home camera from the data's framing (gl3d `home`) */
    home?: (fit: CameraState) => CameraState;
    /** opt-in: a resize keeps the zoom relative to the data's framing */
    keepZoom?: boolean;
    /** opt-in: the canvas's touch-action (the app's: none) */
    touchAction?: string;
    /** opt-in: the context was lost (true) or restored (false) */
    onlost?: (lost: boolean) => void;
    /** opt-in: no context could be made (instead of the "3D needs WebGL2" line) */
    onfail?: () => void;
    /** opt-in (the embed): a turn onto the home camera when the points are first set (gl3d turnIn), read once */
    intro?: { by: number; ms: number; done?: (finished: boolean) => void };
    /** opt-in: the dot's diameter (CSS px) for n cells in a w × h plot, in place of autoMarkerSize × markerSize */
    dotSize?: (n: number, w: number, h: number) => number;
    /** opt-in: no glides (prefers-reduced-motion) */
    still?: () => boolean;
    /** opt-in: the angles zoom 1 is fitted from (gl3d fitAngles) */
    fitAngles?: { yaw: number; pitch: number };
    /** px kept free on the right (the legend, as the 2D scatter's `right`): the data is framed in the rest */
    right?: number;
  } = $props();

  const supported = typeof document === 'undefined' ? true : webgl2Available();
  // no WebGL2 at this mount (contexts used up since the page's first check): `onfail` (the embed's 2D fallback)
  if (!supported) {
    queueMicrotask(() => plotDrawn.fail());
    const f = untrack(() => onfail);
    if (f) queueMicrotask(f);
  }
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
        oncamera: (c, framed) => {
          if (memo && memo.camKey !== ZOOM_PENDING) {
            memo.camKey = untrack(() => viewKey);
            memo.cam = framed ? null : c;
          }
          oncamera?.(c, framed);
        },
        onframe: (dt) => onframe?.(dt),
        // the opt-ins are read when used, so a prop change applies without a new renderer
        gestures: untrack(() => gestures),
        home: untrack(() => home) ? (fit) => home!(fit) : undefined,
        keepZoom: untrack(() => keepZoom),
        still: untrack(() => still) ? () => still!() : undefined,
        fitAngles: untrack(() => fitAngles),
        onlost: (lost) => onlost?.(lost),
      });
    } catch {
      failed = true;
      untrack(() => {
        plotDrawn.fail();
        onfail?.();
      });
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

  $effect(() => {
    r?.setInset(right);
  });

  // positions: normalized and uploaded only when they change
  let lastKey: string | undefined;
  $effect(() => {
    const [X, Y, Z, A] = [x, y, z, aspect];
    if (!r) return;
    const key = untrack(() => viewKey);
    r.setPoints(X, Y, Z, { aspect: A, fit: key !== lastKey ? 'ease' : 'keep' });
    // the camera kept for this data (a hidden tab shown again, a restored view)
    const m = untrack(() => memo);
    if (m && key !== lastKey) {
      if (m.cam && (m.camKey === key || m.camKey === ZOOM_PENDING)) r.setCamera(m.cam as CameraState);
      m.camKey = key;
    }
    if (lastKey === undefined) {
      const t = untrack(() => intro);
      if (t) r.turnIn(t.by, t.ms, t.done);
    }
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

  const diameter = $derived(dotSize ? dotSize(enc.n, Math.max(w, 1), Math.max(h, 1)) : autoMarkerSize(enc.n, Math.max(w, 1), Math.max(h, 1)) * markerSize);
  $effect(() => {
    if (r && theme) r.setStyle({ size: diameter, theme, labels, cue: 0.4 });
  });

  $effect(() => {
    if (r) r.hoverEnabled = hoverOn;
  });

  $effect(() => {
    r?.setLabels(catLabels);
  });

  $effect(() => {
    r?.setSpin(spin);
  });

  /** Frame the data again from the default angle (double-click does the same). */
  export function resetView() {
    r?.reset(true);
  }

  /** Stop the intro turn where it is (any input). */
  export function stopTurn() {
    r?.stopTurn();
  }

  /** End the intro turn on the home camera (the plot left the screen). */
  export function finishTurn() {
    r?.finishTurn();
  }

  export function camera(): CameraState | null {
    return r?.getCamera() ?? null;
  }

  /** The distance at which the data just fits the view (zoom 1); 0 before the renderer exists. */
  export function fitDistance(): number {
    return r?.fitDistance() ?? 0;
  }

  /** ms of the last hover pick (the CPU projection of all points) */
  export function pickMs(): number {
    return r?.lastPickMs ?? 0;
  }

  export function setCamera(c: CameraState, animate = false) {
    r?.setCamera(c, animate);
  }

  /** The view at `scale` device px per CSS px (PNG export) and its CSS size. */
  export function capture(scale: number): { canvas: HTMLCanvasElement; w: number; h: number } | null {
    const c = r?.capture(scale);
    return c ? { canvas: c, w, h } : null;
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

<div class="wrap" class:dim bind:this={wrap}>
  {#if supported && !failed}
    <canvas bind:this={cv} aria-label={label} style="width:{w}px;height:{h}px" style:touch-action={touchAction}></canvas>
    <canvas bind:this={ov} class="overlay" aria-hidden="true" style="width:{w}px;height:{h}px"></canvas>
    {#if tip}
      <div class="tip" role="tooltip" style={tip.style}>
        <span class="name">{valueName}</span>
        <strong>{tip.value}</strong>
      </div>
    {/if}
  {:else if !onfail}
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
  .wrap.dim canvas {
    opacity: 0.6;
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
  }
  .name {
    font-family: var(--sc-font-mono);
    color: var(--sc-muted);
  }
  .tip strong {
    font-weight: var(--sc-fw-semibold);
  }
</style>
