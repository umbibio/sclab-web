<!-- The cell scatter (Plot.dc.html canvas): points on a 2D canvas, device pixel ratio aware, colors from the design
     tokens. Drag pans, the wheel zooms around the pointer (both keep the color; a new data key or axes reset the view).
     While panning or zooming a large plot, the last full drawing is moved as a bitmap and redrawn once the gesture
     settles. Hover (HoverReadout): on obs scatters (`ticks`) a dashed crosshair to both axes with the values there as
     pills (original values on scaled axes); the topmost point under the pointer, else the nearest within 8 px (a grid
     index built once per positions: plot/render pick), gets a 2 px ink ring and a tooltip (barcode, the axes' values,
     the color row); embeddings the tooltip only. While a lasso, box or path is drawn: the crosshair only. Touch: press
     and hold 400 ms shows the same, release hides it. Lines over the points (`overlays`, data
     coordinates: a drawn path with its vertices, a fitted curve with an arrowhead) are drawn ink on a halo (Principal
     curve's: ink at 70%, no halo, a start tick and its direction). With `ondraw`,
     a drag draws a stroke (dashed) instead of panning and hands it over in data coordinates on release; a stroke ending
     near its start closes on it. With `select` (lasso or box), a drag draws the shape instead and hands it over in data
     coordinates on release, with how it combines (selKeys: plain replace, Shift add, Alt subtract, Ctrl/⌘ intersect;
     read from the keys held once the pointer moved 4 px and while it drags, keys pressed mid-drag too). While dragged:
     replace / add accent 1.5 px with an 8% accent fill, subtract ink-2 dashed 4 4 without fill, intersect accent dotted
     1 3 with the fill. A click without a drag hands over nothing. `outlines`: the selection's shapes on this plot, kept
     drawn (ink on a halo; dashed when subtracted). With `axisBands` (any 2D plot; with `ticks` the margins are the tick-label gutters) the left and bottom margins take a
     drag along the axis: a band across the plot, handed over as an axis range (`onband`) with the same modifiers;
     col-resize / row-resize cursors; no tool needs to be on. `catLabels` ("Labels on plot", plot/catLabels): the
     category names at their medians, placed at each drawing (nudged, the smaller hidden on overlap, off-plot anchors
     hidden), over the points and under the overlays; the export reads them as placed (snapshot). -->
<script lang="ts">
  import { selMode } from '../../state/selMode.svelte';
  import { onDestroy } from 'svelte';
  import { drawTicks, TICK_MARGIN } from '../../plot/axes';
  import { plotDrawn } from '../../plot/firstDraw';
  import { readTheme, type PlotTheme } from '../../plot/colormaps';
  import { factorsOf, slotColors, type Encoded } from '../../plot/encode';
  import { autoMarkerSize, buildAtlas, buildGrid, drawPoints, equalize, fitView, pick, sameView, type Atlas, type Rect, type View } from '../../plot/render';
  import { viewTicks } from '../../plot/ticks';
  import { NO_LABELS, type AxisLabels } from '../../plot/labelBoxes';
  import type { Positions } from '../../state/plotData.svelte';
  import { fmtAxis, fmtCell, inv, type AxisScale } from '../../plot/scale';
  import HoverReadout, { type Pill, type ReadoutRow, type ReadoutTip } from './HoverReadout.svelte';
  import type { Overlay, Pt } from '../../state/pseudotime.svelte';
  import { selection } from '../../state/selection.svelte';
  import type { DrawnShape, SelOp } from '../../plot/select';
  import { MOD_MOVE_PX, opOf, type ModKeys } from '../../plot/selKeys';
  import { drawLabels, labelBoxes, labelFont, placeLabels, type CatMedian, type Placed } from '../../plot/catLabels';

  let {
    pos,
    enc,
    markerSize = 1,
    opacity = 1,
    equal = false,
    hover: hoverOn = true,
    viewKey,
    right = 0,
    dim = false,
    ticks = null,
    label,
    axisNames = null,
    colorRow = null,
    barcode = null,
    memo,
    overlays = [],
    ondraw = null,
    select = null,
    onselect = null,
    outlines = [],
    axisBands = false,
    onband = null,
    catLabels = [],
  }: {
    pos: Positions;
    enc: Encoded;
    /** multiplier of the automatic marker size */
    markerSize?: number;
    opacity?: number;
    equal?: boolean;
    hover?: boolean;
    /** a new value resets the view (data key and axes) */
    viewKey: string;
    /** px kept free on the right (the legend) */
    right?: number;
    dim?: boolean;
    /** axis ticks and tick values (obs scatters) and the axes' scales; null: titles only (embeddings: no crosshair) */
    ticks?: { scales: [AxisScale, AxisScale] } | null;
    /** aria label */
    label: string;
    /** the tooltip's x and y rows (obs scatters: the columns); null: none (embeddings) */
    axisNames?: [string, string] | null;
    /** the tooltip's color row of cell i (null: none) */
    colorRow?: ((i: number) => ReadoutRow | null) | null;
    /** the barcode of cell i (fetched once per cell) */
    barcode?: ((i: number) => Promise<string>) | null;
    /** where the pan and zoom outlive this component (a hidden tab) */
    memo?: { key: string; view: unknown };
    overlays?: Overlay[];
    /** drawing mode: a drag draws a stroke, handed over on release */
    ondraw?: ((pts: Pt[]) => void) | null;
    /** selection tool: a drag draws a lasso or a box (drawing mode `ondraw` comes first) */
    select?: 'lasso' | 'box' | null;
    onselect?: ((shape: DrawnShape, op: SelOp) => void) | null;
    /** the selection's shapes drawn on this plot (data coordinates; box as its 2 corners): kept as outlines */
    outlines?: { op: SelOp; kind: 'lasso' | 'box'; pts: Pt[] }[];
    /** the margins take an axis drag (embeddings): the drag's ends in data units of that axis */
    axisBands?: boolean;
    onband?: ((axis: 'x' | 'y', lo: number, hi: number, op: SelOp) => void) | null;
    /** "Labels on plot": the categories' names at their medians (data units), dimmed when none of their cells is
     *  selected; placed (nudged, the smaller hidden) at each drawing (plot/catLabels) */
    catLabels?: (CatMedian & { dim?: boolean })[];
  } = $props();

  /** drawing: a vertex every this many px of drag; a stroke ending this close to its start closes */
  const DRAW_STEP_PX = 8;
  const CLOSE_PX = 16;
  /** lasso: a vertex every this many px of drag */
  const LASSO_STEP_PX = 3;

  const PAD = 10;
  /** the margin an axis drag starts in (embeddings, which draw no tick labels there; a plot with ticks uses TICK_MARGIN) */
  const GUTTER = 16;
  /** a band's far side: past any plot, clipped */
  const FAR = 1e9;
  const SETTLE_MS = 140;
  /** a full drawing slower than this moves the bitmap while panning or zooming */
  const SLOW_MS = 12;

  let wrap = $state<HTMLDivElement>();
  let canvas = $state<HTMLCanvasElement>();
  let w = $state(0);
  let h = $state(0);
  let dpr = $state(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);
  /** bumped when the theme may have changed */
  let themeTick = $state(0);
  /** the user's window (pan/zoom); null = fit the data */
  let zoom = $state.raw<View | null>(null);
  let hoverI = $state(-1);
  /** the pointer over the canvas (CSS px) while the readout shows; null: none */
  let pointer = $state<{ x: number; y: number } | null>(null);
  /** the hovered cell's barcode once known */
  let code = $state<{ i: number; text: string } | null>(null);

  const gut = $derived(axisBands && !ondraw);
  const padL = $derived(ticks ? TICK_MARGIN.l : gut ? GUTTER : PAD);
  const padB = $derived(ticks ? TICK_MARGIN.b : gut ? GUTTER : PAD);
  const rect = $derived<Rect>({ l: padL, t: PAD, w: Math.max(10, w - padL - PAD - right), h: Math.max(10, h - PAD - padB) });
  const fit = $derived(fitView(pos.x_range, pos.y_range, rect, equal));
  const view = $derived(zoom ? (equal ? equalize(zoom, rect) : zoom) : fit);
  const diameter = $derived(autoMarkerSize(pos.n, rect.w, rect.h) * markerSize);
  const grid = $derived(buildGrid(pos.x, pos.y, pos.x_range, pos.y_range));
  /** draw position of each point (topmost = highest) */
  const rank = $derived.by(() => {
    const r = new Uint32Array(enc.n);
    for (let j = 0; j < enc.order.length; j++) r[enc.order[j]] = j;
    return r;
  });

  let lastKey = '';
  $effect.pre(() => {
    if (viewKey !== lastKey) {
      // the first time: the window this tab had, if it showed the same data
      zoom = !lastKey && memo?.key === viewKey ? (memo.view as View | null) : null;
      lastKey = viewKey;
      hoverI = -1;
      pointer = null;
    }
  });

  $effect(() => {
    if (memo) {
      memo.key = viewKey;
      memo.view = zoom;
    }
  });

  // size and pixel ratio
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
    // a moved window or a browser zoom changes the ratio without a resize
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
    // theme: a class, style or data attribute on <html>/<body>, or the system scheme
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

  // ---------------------------------------------------------------- drawing

  let theme: PlotTheme | null = null;
  let atlas: Atlas | null = null;
  let atlasKey = '';
  /** the last full drawing of the points (device px) and the view it shows */
  let layer: HTMLCanvasElement | null = null;
  let layerView: View | null = null;
  let renderMs = 0;
  let interacting = false;
  let settleT: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;

  function ensureLayer(W: number, H: number) {
    if (!layer) layer = document.createElement('canvas');
    if (layer.width !== W || layer.height !== H) {
      layer.width = W;
      layer.height = H;
    }
    return layer;
  }

  /** Draw every point into the layer for the current view. */
  function renderLayer() {
    if (!canvas || !theme) return;
    const t0 = performance.now();
    const W = Math.round(w * dpr);
    const H = Math.round(h * dpr);
    const L = ensureLayer(W, H);
    const ctx = L.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const colors = slotColors(enc, theme);
    const factors = factorsOf(enc);
    const key = `${colors.join(',')}|${factors.join(',')}|${diameter.toFixed(3)}|${dpr}`;
    if (!atlas || key !== atlasKey) {
      atlas = buildAtlas(colors, factors, diameter, dpr);
      atlasKey = key;
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.l * dpr, rect.t * dpr, rect.w * dpr, rect.h * dpr);
    ctx.clip();
    drawPoints(ctx, pos.x, pos.y, enc, atlas, view, rect, dpr, opacity);
    ctx.restore();
    layerView = view;
    renderMs = performance.now() - t0;
  }

  /** Put the layer on screen (moved to the current view if it was drawn for another), then the frame and the hover ring. */
  function composite() {
    const cv = canvas;
    if (!cv || !layer || !layerView || !theme) return;
    const W = Math.round(w * dpr);
    const H = Math.round(h * dpr);
    if (cv.width !== W) cv.width = W;
    if (cv.height !== H) cv.height = H;
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const lv = layerView;
    const v = view;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.l * dpr, rect.t * dpr, rect.w * dpr, rect.h * dpr);
    ctx.clip();
    if (lv === v) ctx.drawImage(layer, 0, 0);
    else {
      // data -> screen is linear: the layer drawn for lv, shown for v
      const a = (lv.x1 - lv.x0) / (v.x1 - v.x0);
      const b = rect.l + ((lv.x0 - v.x0) / (v.x1 - v.x0)) * rect.w - a * rect.l;
      const c = (lv.y1 - lv.y0) / (v.y1 - v.y0);
      const bottom = rect.t + rect.h;
      const d = bottom - ((lv.y0 - v.y0) / (v.y1 - v.y0)) * rect.h - c * bottom;
      ctx.setTransform(a, 0, 0, c, b * dpr, d * dpr);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(layer, 0, 0);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    ctx.restore();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.strokeStyle = theme.frame;
    ctx.lineWidth = 1;
    ctx.strokeRect(rect.l + 0.5, rect.t + 0.5, rect.w - 1, rect.h - 1);
    tickLabels = ticks ? drawTicks(ctx, viewTicks(v, rect, ticks.scales), rect, theme, dpr, { l: 0, r: w }) : NO_LABELS;
    placed = placeCats(ctx);
    if (placed.length) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(rect.l, rect.t, rect.w, rect.h);
      ctx.clip();
      drawLabels(ctx, placed, theme);
      ctx.restore();
    }
    drawOverlays(ctx);
    plotDrawn.mark();
    const i = hoverI;
    if (hoverOn && i >= 0 && i < pos.n) {
      // the nearest cell: a 2 px ink ring
      const p = toScreen(i);
      if (p) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(4, diameter / 2 + 2), 0, Math.PI * 2);
        ctx.strokeStyle = theme.ink;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
  }

  /** the category labels as last placed (canvas CSS px), for the export */
  let placed: Placed[] = [];
  /** Place the category labels for the current view: at their medians, nudged, the smaller hidden on overlap. */
  function placeCats(ctx: CanvasRenderingContext2D): Placed[] {
    if (!catLabels.length || !theme) return [];
    ctx.save();
    ctx.font = labelFont(theme.font);
    const items = labelBoxes(
      catLabels,
      (m) => {
        const x = sx(m.x);
        const y = sy(m.y);
        return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
      },
      (t) => ctx.measureText(t).width,
    );
    ctx.restore();
    return placeLabels(items, rect);
  }

  const sx = (x: number) => rect.l + ((x - view.x0) / (view.x1 - view.x0)) * rect.w;
  const sy = (y: number) => rect.t + rect.h - ((y - view.y0) / (view.y1 - view.y0)) * rect.h;
  const dataAt = (px: number, py: number): Pt => [
    view.x0 + ((px - rect.l) / rect.w) * (view.x1 - view.x0),
    view.y0 + ((rect.t + rect.h - py) / rect.h) * (view.y1 - view.y0),
  ];

  /** The overlays and the stroke being drawn: ink on a white halo, clipped to the plot. */
  function drawOverlays(ctx: CanvasRenderingContext2D) {
    if (!theme) return;
    drawSel(ctx);
    const lines: Overlay[] = live ? [...overlays, { pts: live, draft: true }] : overlays;
    if (!lines.length) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.l, rect.t, rect.w, rect.h);
    ctx.clip();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const o of lines) {
      const pts = o.pts.map(([x, y]) => [sx(x), sy(y)]).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
      if (pts.length < 2) continue;
      if (o.curve) {
        drawCurve(ctx, pts, o.curve, o.centre ? [sx(o.centre[0]), sy(o.centre[1])] : null);
        continue;
      }
      const path = () => {
        ctx.beginPath();
        pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        if (o.arrow) {
          // an arrowhead along the last stretch of the curve (direction of increasing pseudotime)
          const [ex, ey] = pts[pts.length - 1];
          let j = pts.length - 2;
          while (j > 0 && Math.hypot(ex - pts[j][0], ey - pts[j][1]) < 10) j--;
          const a = Math.atan2(ey - pts[j][1], ex - pts[j][0]);
          ctx.moveTo(ex - 9 * Math.cos(a - 0.45), ey - 9 * Math.sin(a - 0.45));
          ctx.lineTo(ex, ey);
          ctx.lineTo(ex - 9 * Math.cos(a + 0.45), ey - 9 * Math.sin(a + 0.45));
        }
      };
      ctx.setLineDash([]);
      path();
      ctx.strokeStyle = theme.halo;
      ctx.lineWidth = 6.5;
      ctx.stroke();
      ctx.setLineDash(o.draft ? [6, 5] : []);
      path();
      ctx.strokeStyle = theme.overlay;
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.setLineDash([]);
      if (o.dots) {
        for (const [x, y] of pts) {
          ctx.beginPath();
          ctx.arc(x, y, 3, 0, Math.PI * 2);
          ctx.fillStyle = theme.halo;
          ctx.fill();
          ctx.strokeStyle = theme.overlay;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  /** Shape outlines (Plot.dc.html drawSel), clipped to the plot: the selection's shapes on this plot, ink 2 px on a
   *  4.5 px white halo, no fill, dashed for a subtracted shape; the one being dragged styled by its op (see the top). */
  function drawSel(ctx: CanvasRenderingContext2D) {
    if (!theme) return;
    if (!outlines.length && !sel?.moved) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.l, rect.t, rect.w, rect.h);
    ctx.clip();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const shapePath = (o: { kind: 'lasso' | 'box'; pts: Pt[]; live?: boolean }) => {
      const pts = o.pts.map(([x, y]) => [sx(x), sy(y)]);
      if (o.kind === 'lasso' && pts.length < 2) return null;
      return () => {
        ctx.beginPath();
        if (o.kind === 'box') {
          const [p, q] = pts;
          ctx.rect(Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.abs(q[0] - p[0]), Math.abs(q[1] - p[1]));
        } else {
          pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
          if (!o.live || pts.length > 2) ctx.closePath();
        }
      };
    };
    for (const o of outlines) {
      const path = shapePath(o);
      if (!path) continue;
      ctx.setLineDash(o.op === 'sub' ? [6, 5] : []);
      path();
      ctx.strokeStyle = theme.halo;
      ctx.lineWidth = 4.5;
      ctx.stroke();
      path();
      ctx.strokeStyle = theme.overlay;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    // the shape being dragged, styled by its op
    const path = sel?.moved ? shapePath({ ...sel, live: true }) : null;
    if (sel && path) {
      const sub = sel.op === 'sub';
      if (!sub) {
        path();
        ctx.globalAlpha = 0.08;
        ctx.fillStyle = theme.accent;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.setLineDash(sub ? [4, 4] : sel.op === 'and' ? [1, 3] : []);
      ctx.lineCap = sel.op === 'and' ? 'butt' : 'round';
      path();
      ctx.strokeStyle = sub ? theme.ink2 : theme.accent;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Principal curve (Plot.dc.html drawCurve, drawOpenCurve), in screen px: 2 px ink at 70%, no halo; a "start" tick
   *  across vertex 0 with its label (outside a closed curve, before an open one's start); a chevron a sixth of the way
   *  round (closed) or an arrowhead at the end (open), pointing where the order increases. Polar (drawPolarCurve): the
   *  same line, a crosshair at the centre, a dashed ray from it through vertex 0 (the zero angle) labelled "start", and
   *  a chevron showing the direction. */
  function drawCurve(ctx: CanvasRenderingContext2D, pts: number[][], kind: 'closed' | 'open' | 'polar', centre: number[] | null) {
    if (!theme) return;
    const closed = kind !== 'open';
    const n = pts.length;
    // a closed curve repeats its first vertex at the end
    const at = (i: number) => (closed ? pts[(((i % (n - 1)) + (n - 1)) % (n - 1))] : pts[Math.max(0, Math.min(n - 1, i))]);
    /** unit tangent at vertex k, over neighbours a few px apart */
    const tan = (k: number): [number, number] => {
      let dx = 0;
      let dy = 0;
      for (let m = 1; m < 24; m++) {
        const p = at(k + m);
        const q = at(k - m);
        [dx, dy] = [p[0] - q[0], p[1] - q[1]];
        if (Math.hypot(dx, dy) >= 6) break;
      }
      const l = Math.hypot(dx, dy) || 1;
      return [dx / l, dy / l];
    };
    const L = 10;
    /** a chevron at p pointing along u: tip ahead of p (`tip` 0.4) or at p (0) */
    const chevron = (p: number[], u: [number, number], tip: number) => {
      ctx.beginPath();
      ctx.moveTo(p[0] - L * u[0] + 0.6 * L * u[1], p[1] - L * u[1] - 0.6 * L * u[0]);
      ctx.lineTo(p[0] + tip * L * u[0], p[1] + tip * L * u[1]);
      ctx.lineTo(p[0] - L * u[0] - 0.6 * L * u[1], p[1] - L * u[1] + 0.6 * L * u[0]);
      ctx.stroke();
    };
    ctx.save();
    ctx.setLineDash([]);
    ctx.strokeStyle = theme.ink;
    ctx.fillStyle = theme.ink;
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
    ctx.globalAlpha = 1;
    if (kind === 'polar' && centre && Number.isFinite(centre[0]) && Number.isFinite(centre[1])) {
      const [cx, cy] = centre;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx - 8, cy);
      ctx.lineTo(cx + 8, cy);
      ctx.moveTo(cx, cy - 8);
      ctx.lineTo(cx, cy + 8);
      ctx.stroke();
      // the zero angle: from the centre through vertex 0, a little past the curve
      const [vx, vy] = pts[0];
      const l = Math.hypot(vx - cx, vy - cy) || 1;
      const [ux, uy] = [(vx - cx) / l, (vy - cy) / l];
      const [ex, ey] = [vx + 16 * ux, vy + 16 * uy];
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(cx + 8 * ux, cy + 8 * uy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = `11px ${theme.font}`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = ux < -0.3 ? 'right' : ux > 0.3 ? 'left' : 'center';
      ctx.fillText('start', ex + 4 * ux, ey + (Math.abs(ux) > 0.3 ? 0 : 8 * Math.sign(uy || 1)));
      // direction: a chevron on the curve, where the order grows (counterclockwise from the zero angle)
      ctx.lineWidth = 2;
      const k = Math.round((n - 1) / 2.7);
      chevron(pts[k], tan(k), 0.4);
      ctx.restore();
      return;
    }
    // start tick across the curve at vertex 0
    const s0 = pts[0];
    const u0 = tan(0);
    let [nx, ny] = [-u0[1], u0[0]];
    if (closed) {
      // the label goes outside: away from the curve's middle
      let cx = 0;
      let cy = 0;
      for (let k = 0; k < n - 1; k++) [cx, cy] = [cx + pts[k][0], cy + pts[k][1]];
      [cx, cy] = [cx / (n - 1), cy / (n - 1)];
      if ((s0[0] - cx) * nx + (s0[1] - cy) * ny < 0) [nx, ny] = [-nx, -ny];
    }
    ctx.beginPath();
    ctx.moveTo(s0[0] - nx * 7, s0[1] - ny * 7);
    ctx.lineTo(s0[0] + nx * 7, s0[1] + ny * 7);
    ctx.stroke();
    ctx.font = `11px ${theme.font}`;
    ctx.textBaseline = 'middle';
    if (closed) {
      ctx.textAlign = nx < -0.3 ? 'right' : nx > 0.3 ? 'left' : 'center';
      ctx.fillText('start', s0[0] + nx * 12, s0[1] + ny * 12 + (Math.abs(ny) > 0.3 ? ny * 4 : 0));
      // direction: a chevron a sixth of the way round
      const k = Math.round((n - 1) / 6);
      chevron(pts[k], tan(k), 0.4);
    } else {
      ctx.textAlign = 'center';
      ctx.fillText('start', s0[0] - u0[0] * 22, s0[1] - u0[1] * 14);
      // direction: an arrowhead at the end
      chevron(pts[n - 1], tan(n - 1), 0);
    }
    ctx.restore();
  }

  function toScreen(i: number): { x: number; y: number } | null {
    const v = view;
    const x = rect.l + ((pos.x[i] - v.x0) / (v.x1 - v.x0)) * rect.w;
    const y = rect.t + rect.h - ((pos.y[i] - v.y0) / (v.y1 - v.y0)) * rect.h;
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }

  /** Redraw on the next frame: `full` draws the points again (else only the composite). */
  let wantFull = false;
  function schedule(full: boolean) {
    wantFull ||= full;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!canvas || w <= 0 || h <= 0) return;
      if (wantFull || !layer) {
        // while panning or zooming a slow plot, move the bitmap; draw again once it settles
        if (!(interacting && renderMs > SLOW_MS && layer)) renderLayer();
        wantFull = false;
      }
      composite();
    });
  }

  // a full drawing when what is drawn changes
  $effect(() => {
    void [pos, enc, view, diameter, opacity, w, h, dpr, rect, ticks];
    if (!canvas) return;
    void themeTick;
    theme = readTheme(canvas);
    schedule(true);
  });

  // the hover ring and the overlays only
  $effect(() => {
    void [hoverI, hoverOn, overlays, catLabels];
    schedule(false);
  });

  function settle() {
    clearTimeout(settleT);
    settleT = setTimeout(() => {
      interacting = false;
      // a pan or zoom that came back to the whole data is no zoom (a net-zero gesture is not a change)
      if (zoom && !drag && sameView(view, fit)) zoom = null;
      schedule(true);
    }, SETTLE_MS);
  }

  onDestroy(() => {
    cancelAnimationFrame(frame);
    cancelAnimationFrame(hoverFrame);
    clearTimeout(settleT);
    clearTimeout(holdT);
    clearTimeout(codeT);
  });

  // ---------------------------------------------------------------- interaction

  let drag: { x: number; y: number; v: View; moved: boolean } | null = null;
  let panning = $state(false);
  /** the stroke being drawn (data coordinates) and its last vertex on screen */
  let live: Pt[] | null = null;
  let liveAt = { x: 0, y: 0, x0: 0, y0: 0 };
  /** the lasso or box being dragged: its points in data coordinates (box: the two corners), the last one on screen */
  let sel: { kind: 'lasso' | 'box'; op: SelOp; pts: Pt[]; at: { x: number; y: number; x0: number; y0: number }; moved: boolean; band?: 'x' | 'y' } | null = null;
  /** every change of `sel`: the Select tab's Escape (SelectPanel) reads selection.dragging to leave the key to the drag */
  function setSel(v: typeof sel) {
    sel = v;
    selection.dragging = !!v;
  }
  onDestroy(() => {
    selection.dragging = false;
  });

  const local = (e: MouseEvent) => {
    const r = canvas!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  /** touch: press and hold this long shows the readout (and the finger then moves it); moving this far first pans */
  const HOLD_MS = 400;
  const HOLD_SLOP_PX = 8;
  let holdT: ReturnType<typeof setTimeout> | undefined;
  /** a touch held: the readout follows the finger until it lifts */
  let inspecting = false;

  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    const p = local(e);
    clearTimeout(holdT);
    if (ondraw) {
      live = [dataAt(p.x, p.y)];
      liveAt = { x: p.x, y: p.y, x0: p.x, y0: p.y };
      hoverI = -1;
      pointAt(p.x, p.y);
      canvas!.setPointerCapture(e.pointerId);
      return;
    }
    if (select) {
      const d = dataAt(p.x, p.y);
      setSel({ kind: select, op: 'set', pts: select === 'box' ? [d, d] : [d], at: { x: p.x, y: p.y, x0: p.x, y0: p.y }, moved: false });
      hoverI = -1;
      pointAt(p.x, p.y);
      canvas!.setPointerCapture(e.pointerId);
      return;
    }
    drag = { x: p.x, y: p.y, v: view, moved: false };
    canvas!.setPointerCapture(e.pointerId);
    if (e.pointerType === 'touch') {
      holdT = setTimeout(() => {
        if (!drag || drag.moved) return;
        // held still: no pan, the readout instead
        drag = null;
        inspecting = true;
        hoverMove(p.x, p.y);
      }, HOLD_MS);
    }
  }

  const clampTo = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

  /** A press in the bottom (x) or left (y) margin: a band along that axis is dragged. */
  function bandDown(e: PointerEvent, axis: 'x' | 'y') {
    if (e.button !== 0 || ondraw) return;
    const p = local(e);
    const d = dataAt(clampTo(p.x, rect.l, rect.l + rect.w), clampTo(p.y, rect.t, rect.t + rect.h));
    const a: Pt = axis === 'x' ? [d[0], -FAR] : [-FAR, d[1]];
    setSel({ kind: 'box', band: axis, op: 'set', pts: [a, [...a] as Pt], at: { x: p.x, y: p.y, x0: p.x, y0: p.y }, moved: false });
    hoverI = -1;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
  }

  /** The crosshair follows the pointer (drawing or dragging a shape: crosshair only, no cell). */
  function pointAt(x: number, y: number) {
    pointer = hoverOn && x >= rect.l && x <= rect.l + rect.w && y >= rect.t && y <= rect.t + rect.h ? { x, y } : null;
  }

  function move(e: PointerEvent) {
    const p = local(e);
    if (live || sel) pointAt(p.x, p.y);
    if (inspecting) {
      hoverMove(p.x, p.y);
      return;
    }
    if (live) {
      if (Math.hypot(p.x - liveAt.x, p.y - liveAt.y) < DRAW_STEP_PX) return;
      live.push(dataAt(p.x, p.y));
      liveAt.x = p.x;
      liveAt.y = p.y;
      schedule(false);
      return;
    }
    if (sel) {
      if (!sel.moved && Math.hypot(p.x - sel.at.x0, p.y - sel.at.y0) < MOD_MOVE_PX) return;
      sel.moved = true;
      sel.op = opOf(e, undefined, selMode.mode);
      if (sel.kind === 'box') {
        const d = dataAt(clampTo(p.x, rect.l, rect.l + rect.w), clampTo(p.y, rect.t, rect.t + rect.h));
        sel.pts[1] = sel.band === 'x' ? [d[0], FAR] : sel.band === 'y' ? [FAR, d[1]] : dataAt(p.x, p.y);
      } else {
        if (Math.hypot(p.x - sel.at.x, p.y - sel.at.y) < LASSO_STEP_PX) return;
        sel.pts.push(dataAt(p.x, p.y));
        sel.at.x = p.x;
        sel.at.y = p.y;
      }
      schedule(false);
      return;
    }
    if (ondraw) return;
    if (drag) {
      const dx = p.x - drag.x;
      const dy = p.y - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < (e.pointerType === 'touch' ? HOLD_SLOP_PX : 3)) return;
      clearTimeout(holdT);
      drag.moved = true;
      panning = true;
      interacting = true;
      hoverI = -1;
      pointer = null;
      const kx = (drag.v.x1 - drag.v.x0) / rect.w;
      const ky = (drag.v.y1 - drag.v.y0) / rect.h;
      zoom = { x0: drag.v.x0 - dx * kx, x1: drag.v.x1 - dx * kx, y0: drag.v.y0 + dy * ky, y1: drag.v.y1 + dy * ky };
      settle(); // a held drag that stops moving draws again too
      return;
    }
    hoverMove(p.x, p.y);
  }

  let hoverFrame = 0;
  let hoverWant: { x: number; y: number } | null = null;
  /** the nearest cell counts within this many px of the pointer */
  const NEAR_PX = 8;

  function hoverMove(x: number, y: number) {
    if (!hoverOn) return;
    hoverWant = { x, y };
    if (hoverFrame) return;
    hoverFrame = requestAnimationFrame(() => {
      hoverFrame = 0;
      const q = hoverWant;
      if (!q) return;
      const inside = q.x >= rect.l && q.x <= rect.l + rect.w && q.y >= rect.t && q.y <= rect.t + rect.h;
      const r = Math.max(3, diameter / 2) + 1;
      const i = inside && grid ? pick(grid, pos.x, pos.y, rank, view, rect, q.x, q.y, r, NEAR_PX) : -1;
      hoverI = i;
      pointer = inside ? q : null;
    });
  }

  // the hovered cell's barcode: asked once the pointer rests on it
  let codeT: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    const i = hoverI;
    const get = barcode;
    clearTimeout(codeT);
    if (i < 0 || !get || code?.i === i) return;
    code = null;
    codeT = setTimeout(() => {
      get(i).then(
        (text) => {
          if (hoverI === i) code = { i, text };
        },
        () => {},
      );
    }, 60);
  });

  function up(e?: PointerEvent) {
    if (live) {
      const pts = live;
      live = null;
      if (e?.type === 'pointerup') {
        const p = local(e);
        if (Math.hypot(p.x - liveAt.x, p.y - liveAt.y) >= 2) pts.push(dataAt(p.x, p.y));
        // ends near the start: a closed path
        if (pts.length >= 4 && Math.hypot(p.x - liveAt.x0, p.y - liveAt.y0) < CLOSE_PX) pts[pts.length - 1] = [...pts[0]];
        if (pts.length >= 2) ondraw?.(pts);
      }
      pointer = null;
      schedule(false);
      return;
    }
    if (sel) {
      const d = sel;
      setSel(null);
      if (e?.type === 'pointerup' && d.moved && d.band) {
        // an axis drag: its ends along that axis
        const p = local(e);
        const b = dataAt(clampTo(p.x, rect.l, rect.l + rect.w), clampTo(p.y, rect.t, rect.t + rect.h));
        const k = d.band === 'x' ? 0 : 1;
        onband?.(d.band, Math.min(d.pts[0][k], b[k]), Math.max(d.pts[0][k], b[k]), opOf(e, undefined, selMode.mode));
      } else if (e?.type === 'pointerup' && d.moved) {
        const p = local(e);
        d.op = opOf(e, undefined, selMode.mode);
        if (d.kind === 'box') {
          const b = dataAt(p.x, p.y);
          const a = d.pts[0];
          onselect?.({ type: 'box', x: [Math.min(a[0], b[0]), Math.max(a[0], b[0])], y: [Math.min(a[1], b[1]), Math.max(a[1], b[1])] }, d.op);
        } else {
          if (Math.hypot(p.x - d.at.x, p.y - d.at.y) >= 1) d.pts.push(dataAt(p.x, p.y));
          onselect?.({ type: 'lasso', polygon: d.pts }, d.op);
        }
      }
      pointer = null;
      schedule(false);
      return;
    }
    clearTimeout(holdT);
    if (inspecting) {
      // a held touch lifted: the readout goes
      inspecting = false;
      leave();
    }
    if (drag?.moved) settle();
    drag = null;
    panning = false;
  }

  function leave() {
    if (live || sel || inspecting) return;
    hoverI = -1;
    pointer = null;
    hoverWant = null;
  }

  function wheel(e: WheelEvent) {
    e.preventDefault();
    const p = local(e);
    const v = view;
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    if (Math.abs(dy) < 0.5) return; // a sideways or sub-pixel wheel is no zoom step
    const f = Math.exp(Math.max(-1, Math.min(1, dy * 0.0015)));
    const cx = v.x0 + ((Math.min(Math.max(p.x, rect.l), rect.l + rect.w) - rect.l) / rect.w) * (v.x1 - v.x0);
    const cy = v.y0 + ((rect.t + rect.h - Math.min(Math.max(p.y, rect.t), rect.t + rect.h)) / rect.h) * (v.y1 - v.y0);
    interacting = true;
    hoverI = -1;
    pointer = null;
    zoom = { x0: cx - (cx - v.x0) * f, x1: cx + (v.x1 - cx) * f, y0: cy - (cy - v.y0) * f, y1: cy + (v.y1 - cy) * f };
    settle();
  }

  // the wheel listener must not be passive (it keeps the page from scrolling)
  $effect(() => {
    const cv = canvas;
    if (!cv) return;
    cv.addEventListener('wheel', wheel, { passive: false });
    return () => cv.removeEventListener('wheel', wheel);
  });

  /** a modifier pressed or released mid-drag changes how the shape combines */
  function modKey(e: KeyboardEvent) {
    if (!sel?.moved) return;
    const op = opOf(e as ModKeys, undefined, selMode.mode);
    if (op === sel.op) return;
    sel.op = op;
    schedule(false);
  }

  /** Escape: drop the lasso or box being dragged (true if there was one). */
  export function cancelSelect(): boolean {
    if (!sel) return false;
    setSel(null);
    schedule(false);
    return true;
  }

  /** Back to the whole data (toolbar Reset view). */
  export function resetView() {
    zoom = null;
  }

  /** Whether the view is zoomed or panned. */
  export function zoomed(): boolean {
    return zoom !== null;
  }

  /** What an export needs to draw this plot as it is. */
  export function snapshot() {
    return { view, rect, diameter, opacity, w, h, theme: canvas ? readTheme(canvas) : null, labels: placed };
  }

  // ---------------------------------------------------------------- the readout

  /** the tick labels as last drawn (the pills hide the ones they cover); read with the pointer, not tracked */
  let tickLabels: AxisLabels = NO_LABELS;

  /** crosshair, pills and the cell's tooltip (see the top) */
  const readout = $derived.by(() => {
    const p = pointer;
    if (!p || !hoverOn) return null;
    const drawing = !!live || !!sel;
    const lines: { x1: number; y1: number; x2: number; y2: number }[] = [];
    const pills: Pill[] = [];
    const bottom = rect.t + rect.h;
    if (ticks) {
      const [dx, dy] = dataAt(p.x, p.y);
      lines.push({ x1: p.x, y1: p.y, x2: rect.l, y2: p.y }, { x1: p.x, y1: p.y, x2: p.x, y2: bottom });
      pills.push(
        { axis: 'x', at: p.x, pos: bottom, text: fmtAxis(inv(ticks.scales[0], dx)), labels: tickLabels.x },
        { axis: 'y', at: p.y, pos: rect.l, text: fmtAxis(inv(ticks.scales[1], dy)), labels: tickLabels.y },
      );
    }
    const i = hoverI;
    let tip: ReadoutTip | null = null;
    if (!drawing && i >= 0 && i < pos.n) {
      const rows: ReadoutRow[] = [];
      if (axisNames) {
        const rx = pos.raw?.x ?? pos.x;
        const ry = pos.raw?.y ?? pos.y;
        rows.push({ label: axisNames[0], value: fmtCell(rx[i]) }, { label: axisNames[1], value: fmtCell(ry[i]) });
      }
      const c = colorRow?.(i);
      if (c) rows.push(c);
      tip = { head: barcode ? (code?.i === i ? code.text : '…') : undefined, rows };
    }
    return { lines, pills, tip };
  });
</script>

<svelte:window onkeydown={modKey} onkeyup={modKey} />

<div class="wrap" bind:this={wrap}>
  <canvas
    bind:this={canvas}
    aria-label={label}
    class:dim
    class:panning
    class:drawing={!!ondraw || !!select}
    style="width:{w}px;height:{h}px"
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
    onpointerleave={leave}
  ></canvas>
  {#if gut}
    <!-- the margins: a drag along an axis selects a range on it (no tool needed) -->
    <div
      class="margin mx"
      data-tip="axis-margin"
      role="presentation"
      style="left:{rect.l}px;top:{rect.t + rect.h}px;width:{rect.w}px;height:{Math.max(0, h - rect.t - rect.h)}px"
      onpointerdown={(e) => bandDown(e, 'x')}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
    ></div>
    <div
      class="margin my"
      role="presentation"
      style="left:0;top:{rect.t}px;width:{rect.l}px;height:{rect.h}px"
      onpointerdown={(e) => bandDown(e, 'y')}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
    ></div>
  {/if}
  {#if readout}
    <HoverReadout {w} {h} {pointer} lines={readout.lines} pills={readout.pills} tip={readout.tip} />
  {/if}
</div>

<style>
  .wrap {
    position: absolute;
    inset: 0;
    overflow: hidden;
  }
  canvas {
    display: block;
    touch-action: none;
    cursor: grab;
  }
  canvas.panning {
    cursor: grabbing;
  }
  canvas.drawing {
    cursor: crosshair;
  }
  .margin {
    position: absolute;
    touch-action: none;
  }
  .mx {
    cursor: col-resize;
  }
  .my {
    cursor: row-resize;
  }
  canvas.dim {
    opacity: 0.6;
  }
</style>
