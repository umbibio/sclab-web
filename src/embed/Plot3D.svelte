<script lang="ts">
  // A 3D embedding (SPEC.md §2.11): the app's Scatter3D (src/lib/ui/plot/Scatter3D.svelte, gl3d.ts), with the embed's
  // rules passed as its opt-ins. Mouse: drag turns, Shift + drag moves; inline, Ctrl/⌘ + scroll zooms and plain scroll
  // shows the hint; one finger scrolls the page (the hint on a drag), two fingers turn, a pinch zooms. In the modal and
  // in fullscreen (`free`) plain scroll zooms, one finger turns, two move and zoom. Double-click or double-tap, `0` and
  // Reset view go back to the starting camera (`cam`). The arrows turn by 15°, + and − zoom. The tooltip is the 2D
  // plot's, for the front-most cell, hidden while the plot turns. `oncam` follows the camera (the embed writes it back).
  // `intro` (read once): a 180° turn onto the starting camera as the plot first draws; any input in the embed stops it
  // where it is, the plot leaving the screen or the tab hidden ends it on the starting camera.
  // Dots: the 2D embedding's size for the same cells (dotSize), kept on screen through a zoom, 1.2× near to 0.8× far.
  // Under reduced motion Reset view and the keys go straight to the camera.
  import { onMount, untrack } from 'svelte';
  import Scatter3D from '../lib/ui/plot/Scatter3D.svelte';
  import type { CameraState, Gestures } from '../lib/plot/gl3d';
  import { fmtValue } from '../lib/plot/encode';
  import { toCamera, fromCamera, keyStep, INTRO_DEG, INTRO_MS, CAM_DEFAULT, type Cam } from './cam';
  import { dotSize, type Scatter3Model } from './draw';
  import { EMBED_TEXT as T } from './text';
  import { EMBED_ICONS as I } from './icons';
  import { HINT_MS } from './config';
  import { dismissOn } from './dismiss';

  let {
    model,
    cam,
    camKey = 0,
    free = false,
    mac = false,
    hidden = false,
    label,
    colorName = '',
    oncam,
    onlost,
    onfail,
    intro = false,
    onintro,
  }: {
    model: Scatter3Model;
    /** the starting camera (home: reset goes back to it) */
    cam: Cam;
    /** bumped when `cam` is set from outside (a link, the host): the camera goes there */
    camKey?: number;
    free?: boolean;
    mac?: boolean;
    /** the context is lost: the plot is kept (it may come back) but not shown */
    hidden?: boolean;
    label: string;
    colorName?: string;
    oncam?: (c: Cam) => void;
    onlost?: (lost: boolean) => void;
    onfail?: () => void;
    /** play the intro turn (the embed decides: the first draw, `intro` not 0, motion allowed, the tab shown) */
    intro?: boolean;
    /** the intro was taken (a plot mounted again doesn't replay it) */
    onintro?: () => void;
  } = $props();

  let s3: ReturnType<typeof Scatter3D> | undefined = $state();
  let wrap: HTMLDivElement | undefined = $state();
  let moved = $state(false);
  let tip = $state<{ x: number; y: number; title: string; value: string } | null>(null);
  let tipW = $state(0);
  let tipH = $state(0);
  let w = $state(0);
  let h = $state(0);
  let hint = $state('');
  let hintT: ReturnType<typeof setTimeout> | undefined;

  function showHint(text: string) {
    hint = text;
    clearTimeout(hintT);
    hintT = setTimeout(() => (hint = ''), HINT_MS);
  }

  // read when used, so Enlarge and Fullscreen change the rules without a new renderer
  const gestures: Gestures = {
    wheel: (e) => {
      if (free || e.ctrlKey || e.metaKey) {
        hint = '';
        return true;
      }
      showHint(mac ? T.cmdZoom : T.ctrlZoom);
      return false;
    },
    touch: () => (free ? 'one' : 'two'),
    onOneFinger: () => showHint(T.twoFingersTurn),
    tap: true,
  };
  /** prefers-reduced-motion: Reset view and the keys go straight to the camera (no glide) */
  const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** zoom 1 is the data at 85% of the short side from the default view (30, 20), whatever `cam` turns to: a written
   *  `cam` opens the same view again */
  const fitAngles = (({ yaw, pitch }) => ({ yaw, pitch }))(toCamera(CAM_DEFAULT, 1));
  /** home: the starting camera, its zoom on the data's framing */
  const home = (fit: CameraState): CameraState => toCamera(cam, fit.dist, fit.target);

  // the camera set from outside: it becomes home, and the plot goes there
  let lastKey = untrack(() => camKey);
  $effect(() => {
    const k = camKey;
    if (k !== lastKey) {
      lastKey = k;
      s3?.resetView();
    }
  });

  function camera(c: CameraState, atHome: boolean) {
    moved = !atHome;
    const fit = s3?.fitDistance() ?? 0;
    if (fit > 0) oncam?.(fromCamera(c, fit));
  }

  function hover(i: number, at: { x: number; y: number } | null) {
    if (i < 0 || !at) return (tip = null);
    const m = model;
    const v = m.enc.valueText(i);
    const num = m.enc.legend.kind === 'continuous';
    tip = v
      ? { x: at.x, y: at.y, title: num ? colorName : v, value: num ? v : '' }
      : { x: at.x, y: at.y, title: `${m.names[0]} ${fmtValue(m.x[i])}`, value: `${m.names[1]} ${fmtValue(m.y[i])} · ${m.names[2]} ${fmtValue(m.z[i])}` };
  }

  function key(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey || !s3) return;
    const now = s3.camera();
    const fit = s3.fitDistance();
    if (!now || !(fit > 0)) return;
    const next = keyStep(fromCamera(now, fit), e.key);
    if (!next) return;
    e.preventDefault();
    tip = null;
    if (next === 'reset') s3.resetView();
    else s3.setCamera(toCamera(next, fit, now.target), true);
  }

  function reset() {
    s3?.resetView();
  }

  // ---- the intro turn (§2.11) ----
  let introOff: (() => void) | null = null;
  const introOpt = untrack(() => intro)
    ? {
        by: (INTRO_DEG * Math.PI) / 180,
        ms: INTRO_MS,
        done: (finished: boolean) => {
          introOff?.();
          introOff = null;
          // stopped by input: the camera is off the start (Reset view shows)
          if (!finished) moved = true;
        },
      }
    : undefined;

  onMount(() => {
    // the tooltip closes on a tap or click outside the plot, a scroll, Escape
    const off = dismissOn(window, () => wrap, () => (tip = null));
    if (introOpt) {
      onintro?.();
      // any input in the embed stops the turn (a drag, a touch, a scroll, a key, the switch, a picker)
      const stop = () => s3?.stopTurn();
      const end = () => s3?.finishTurn();
      const opts = { capture: true, passive: true } as const;
      const kinds = ['pointerdown', 'touchstart', 'wheel', 'keydown'] as const;
      for (const k of kinds) addEventListener(k, stop, opts);
      const vis = () => document.visibilityState === 'hidden' && end();
      document.addEventListener('visibilitychange', vis);
      // off the screen before it ends: the camera jumps to the end
      const io = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((es) => es.some((e) => !e.isIntersecting) && end());
      if (io && wrap) io.observe(wrap);
      introOff = () => {
        for (const k of kinds) removeEventListener(k, stop, opts);
        document.removeEventListener('visibilitychange', vis);
        io?.disconnect();
      };
    }
    return () => {
      off();
      introOff?.();
      clearTimeout(hintT);
    };
  });
</script>

<!-- the plot takes the focus for its keys (arrows, + and −, 0): an application in the a11y tree -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div class="pa" class:hidden bind:this={wrap} bind:clientWidth={w} bind:clientHeight={h} role="application" aria-label={label} tabindex="0" onkeydown={key}>
  <Scatter3D
    bind:this={s3}
    x={model.x}
    y={model.y}
    z={model.z}
    enc={model.enc}
    labels={model.labels}
    viewKey={model.key}
    {label}
    valueName=""
    onhover={hover}
    oncamera={camera}
    {gestures}
    {home}
    keepZoom
    touchAction={free ? 'none' : 'pan-x pan-y'}
    {onlost}
    {onfail}
    intro={introOpt}
    {dotSize}
    {fitAngles}
    {still}
  />
  {#if tip}
    <div class="tip" bind:offsetWidth={tipW} bind:offsetHeight={tipH} style:left={`${Math.max(4, Math.min(tip.x + 12, w - tipW - 4))}px`} style:top={`${Math.max(4, Math.min(tip.y - 36, h - tipH - 4))}px`}>
      <span class="t">{tip.title}</span>
      {#each tip.value ? tip.value.split(' · ') : [] as line, k (k)}<span class="v">{line}</span>{/each}
    </div>
  {/if}
  {#if moved}
    <button type="button" class="rz" title={T.resetView} aria-label={T.resetView} onclick={reset}>
      <svg viewBox="0 0 24 24" aria-hidden="true">{@html I.reset}</svg>
    </button>
  {/if}
  {#if hint}<div class="hint" role="status">{hint}</div>{/if}
</div>

<style>
  .pa {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }
  /* the ring inside the plot (it clips) */
  .pa:focus-visible {
    outline-offset: -2px;
  }
  .pa.hidden {
    display: none;
  }
  .tip {
    position: absolute;
    z-index: 2;
    display: flex;
    flex-direction: column;
    max-width: 220px;
    padding: var(--sc-s-1) var(--sc-s-2);
    border-radius: var(--sc-r-sm);
    background: var(--sc-overlay);
    color: var(--sc-on-accent);
    pointer-events: none;
  }
  .tip span {
    overflow-wrap: anywhere;
  }
  .tip .v {
    font-family: var(--sc-font-mono);
  }
  .rz {
    position: absolute;
    z-index: 3;
    top: var(--sc-s-1);
    right: var(--sc-s-1);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    padding: 0;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface);
    color: var(--sc-ink-2);
    cursor: pointer;
  }
  .rz svg {
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .hint {
    position: absolute;
    z-index: 3;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    padding: var(--sc-s-1) var(--sc-s-3);
    border-radius: var(--sc-r-sm);
    background: var(--sc-overlay);
    color: var(--sc-on-accent);
    white-space: nowrap;
    pointer-events: none;
  }
</style>
