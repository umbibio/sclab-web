<!-- The 1D plot (Plot.dc.html dims '1D', see plot/dist1dDraw.ts): one variable as a histogram or a density, or grouped
     as violins or strips; a canvas sized to its box (grouped rows below 150 px make the box scroll). Dragging along the
     value axis selects a range of cells: the band draws live and the range goes to `onrange` on release, with how it
     combines (selKeys: the keys held at release, once the pointer moved 4 px). Grouped, a click on a group's label
     picks its category (`oncat`, with the keys held). `cells`: the selected cells, drawn ink (violins: a gray outline with the selected cells' violin inside).
     Hover readout (HoverReadout): a dashed line from the pointer to the value axis with the value there as a pill
     (original values on a scaled axis); a histogram's bin as a tooltip ("1,000–1,250 · 312 cells"); grouped, the group
     under the pointer ("leiden 3 · median 2.41 · n 1,180"); strips: the point under the pointer gets a ring and the
     cell plot's card (barcode, then `pointRows`: the group, the value, the color); split violins: the sub-group
     under the pointer (group, level with its swatch, n, median). While a range is dragged: the line
     and pill only. Touch:
     press and hold 400 ms shows the same, release hides it; a tap on a group's label shows its full name a moment.
     Grouped, the canvas's accessible description lists the groups ("Groups: …", cutLabel.ts GROUP_LABELS_TEXT). -->
<script lang="ts">
  import { selMode } from '../../state/selMode.svelte';
  import { readTheme, type PlotTheme } from '../../plot/colormaps';
  import { splitRows } from '../../plot/split';
  import { plotDrawn } from '../../plot/firstDraw';
  import { binAt, distHeight, distModel, drawDist, groupAt, pointAt, pointXY, rowValueAt, selectedCounts, slotAt, unitAt, valueAt, type DistGeometry, type DistInput } from '../../plot/dist1dDraw';
  import type { Encoded } from '../../plot/encode';
  import { fmtAxis, inv } from '../../plot/scale';
  import { binTip, groupReadout } from '../../plot/scaleText';
  import HoverReadout, { type Pill, type ReadoutRow, type ReadoutTip } from './HoverReadout.svelte';
  import type { SelOp } from '../../plot/select';
  import { MOD_MOVE_PX, opOf } from '../../plot/selKeys';
  import { GROUP_LABELS_TEXT, LABEL_TAP_MS } from '../../plot/cutLabel';

  let {
    input,
    hist,
    bins,
    gkind,
    highlight,
    band = null,
    cells = null,
    right = 0,
    dim = false,
    label,
    groupName = '',
    splitName = '',
    hover: hoverOn = true,
    onrange,
    oncat,
    catTip,
    color = null,
    pointRows = null,
    barcode = null,
  }: {
    input: DistInput;
    hist: 'hist' | 'density';
    bins: string;
    gkind: 'violin' | 'strip';
    /** category codes highlighted from the legend */
    highlight: number[];
    /** the selected range (plotted units) */
    band?: [number, number] | null;
    /** the selected cells (1 = in), drawn ink */
    cells?: Uint8Array | null;
    /** px kept free on the right (the legend) */
    right?: number;
    dim?: boolean;
    label: string;
    /** grouped: the group column (the readout names the group by it) */
    groupName?: string;
    /** violins split: the Split by column (the readout names the level by it) */
    splitName?: string;
    /** the hover readout (the plot's Hover info) */
    hover?: boolean;
    /** a range was dragged (plotted units), and how it combines */
    onrange?: (lo: number, hi: number, op: SelOp) => void;
    /** grouped: a group's label was clicked (its category code), and how it combines */
    oncat?: (code: number, op: SelOp) => void;
    /** the tooltip over a group's label ("Select leiden = 3"), with the group's selected cells of all while a selection exists */
    catTip?: (code: number, sel: { n: number; of: number } | null) => string;
    /** strips: the points' colors and draw order (the Color by, encoded as on the 2D plot); null: the group colors */
    color?: Encoded | null;
    /** strips: the hover card's rows of cell i */
    pointRows?: ((i: number) => ReadoutRow[]) | null;
    /** the barcode of cell i (fetched once per cell) */
    barcode?: ((i: number) => Promise<string>) | null;
  } = $props();

  let tip = $state('');
  let wrap = $state<HTMLDivElement>();
  let cv = $state<HTMLCanvasElement>();
  let w = $state(0);
  let h = $state(0);
  let dpr = $state(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);
  let themeTick = $state(0);
  let theme = $state.raw<PlotTheme | null>(null);
  let drag = $state<{ a: number; b: number; row: number; x: number; y: number; moved: boolean } | null>(null);
  /** a press on a group's label: its code (a click picks it) */
  let press: { code: number; x: number; y: number } | null = null;
  /** the pointer is over a group's label */
  let overCat = $state(false);
  let geo = $state.raw<DistGeometry | null>(null);
  /** the pointer over the canvas while the readout shows (CSS px); null: none */
  let pointer = $state<{ x: number; y: number } | null>(null);
  const HOLD_MS = 400;
  const HOLD_SLOP_PX = 8;
  let holdT: ReturnType<typeof setTimeout> | undefined;
  /** a touch held: the readout follows the finger until it lifts */
  let inspecting = $state(false);
  /** touch: a tapped group label's full name, shown a moment (no hover on touch) */
  let tapped = $state<{ x: number; y: number; text: string } | null>(null);
  let tapT: ReturnType<typeof setTimeout> | undefined;
  const uid = $props.id();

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
    const bump = () => themeTick++;
    const mo = new MutationObserver(bump);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    mo.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  });

  $effect(() => {
    void themeTick;
    if (cv) theme = readTheme(cv);
  });

  /** values and groups: computed once per data (quartiles, violin shapes) */
  const model = $derived(distModel(input));
  const ch = $derived(model && w > 0 && h > 0 ? distHeight(model, w, h, right) : h);
  const shown = $derived<[number, number] | null>(drag ? [Math.min(drag.a, drag.b), Math.max(drag.a, drag.b)] : band);

  $effect(() => {
    const m = model;
    if (!cv || !theme || !m || w <= 0 || ch <= 0) return;
    const W = Math.round(w * dpr);
    const H = Math.round(ch * dpr);
    if (cv.width !== W) cv.width = W;
    if (cv.height !== H) cv.height = H;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    geo = drawDist(ctx, m, w, ch, dpr, { hist, bins, gkind, highlight, band: shown, cells, theme, right, color });
    plotDrawn.mark();
  });

  const local = (e: PointerEvent) => {
    const r = cv!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  function down(e: PointerEvent) {
    if (!geo || e.button !== 0) return;
    const p = local(e);
    // a label: a click picks its group; a tap names it too (touch, with or without picking)
    const code = oncat || e.pointerType === 'touch' ? groupAt(geo, p.x, p.y) : null;
    if (code != null) {
      press = { code, x: p.x, y: p.y };
      e.preventDefault();
      return;
    }
    if (!onrange) return;
    const at = valueAt(geo, p.x, p.y, false);
    if (!at) return;
    cv!.setPointerCapture(e.pointerId);
    drag = { a: at.v, b: at.v, row: at.row, x: p.x, y: p.y, moved: false };
    pointer = hoverOn ? p : null;
    e.preventDefault();
    clearTimeout(holdT);
    if (e.pointerType === 'touch') {
      holdT = setTimeout(() => {
        if (!drag || drag.moved) return;
        // held still: no range, the readout instead
        drag = null;
        inspecting = true;
      }, HOLD_MS);
    }
  }

  function move(e: PointerEvent) {
    if (!geo) return;
    const p = local(e);
    pointer = hoverOn ? p : null;
    if (inspecting) return;
    if (drag && e.pointerType === 'touch' && !drag.moved && Math.hypot(p.x - drag.x, p.y - drag.y) < HOLD_SLOP_PX) return;
    if (drag) clearTimeout(holdT);
    if (!drag) {
      const g = oncat ? groupAt(geo, p.x, p.y) : null;
      overCat = g != null;
      tip = g != null && catTip ? catTip(g, model && cells ? (selectedCounts(model, cells)?.get(g) ?? null) : null) : '';
      return;
    }
    const at = valueAt(geo, p.x, p.y, true, drag.row >= 0 ? drag.row : null);
    if (!at) return;
    drag = { ...drag, b: at.v, moved: drag.moved || Math.hypot(p.x - drag.x, p.y - drag.y) >= MOD_MOVE_PX };
  }

  function up(e: PointerEvent) {
    const d = drag;
    const c = press;
    drag = null;
    press = null;
    clearTimeout(holdT);
    if (inspecting) {
      inspecting = false;
      pointer = null;
      return;
    }
    if (e.pointerType === 'touch') pointer = null;
    if (e.type !== 'pointerup') return;
    if (c && geo) {
      const p = local(e);
      if (Math.hypot(p.x - c.x, p.y - c.y) < MOD_MOVE_PX && groupAt(geo, p.x, p.y) === c.code) {
        if (e.pointerType === 'touch') showName(c.code, p);
        oncat?.(c.code, opOf(e, undefined, selMode.mode));
      }
      return;
    }
    if (d?.moved && d.a !== d.b) onrange?.(Math.min(d.a, d.b), Math.max(d.a, d.b), opOf(e, undefined, selMode.mode));
  }

  /** touch: group `code`'s full name at `p` for LABEL_TAP_MS */
  function showName(code: number, p: { x: number; y: number }) {
    clearTimeout(tapT);
    tapped = { ...p, text: input.group?.categories[code] ?? String(code) };
    tapT = setTimeout(() => (tapped = null), LABEL_TAP_MS);
  }
  $effect(() => () => clearTimeout(tapT));

  /** the accessible description: the groups drawn (every group of the model), by their full names */
  const groupsText = $derived(model?.groups ? GROUP_LABELS_TEXT.groups(model.groups.map((g) => input.group?.categories[g.code] ?? String(g.code))) : '');

  // ---------------------------------------------------------------- the readout

  /** strips: the cell under the pointer (-1: none) and its barcode once known */
  const hoverI = $derived(pointer && geo && hoverOn && !drag && pointRows ? pointAt(geo, pointer.x, pointer.y) : -1);
  let code = $state<{ i: number; text: string } | null>(null);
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
  $effect(() => () => clearTimeout(codeT));
  const ring = $derived(hoverI >= 0 && geo ? pointXY(geo, hoverI) : null);

  const readout = $derived.by(() => {
    const p = pointer;
    const g = geo;
    const m = model;
    if (!p || !g || !m || !hoverOn) return null;
    const s = input.scale;
    const lines: { x1: number; y1: number; x2: number; y2: number }[] = [];
    const pills: Pill[] = [];
    let tipOut: ReadoutTip | null = null;
    const dragging = !!drag;
    if (g.kind === 'h') {
      if (p.x < g.x0 || p.x > g.x1 || p.y < g.y0 || p.y > g.y1) return null;
      const v = g.lo + ((p.x - g.x0) / (g.x1 - g.x0)) * (g.hi - g.lo);
      lines.push({ x1: p.x, y1: p.y, x2: p.x, y2: g.y1 });
      pills.push({ axis: 'x', at: p.x, pos: g.y1, text: fmtAxis(inv(s, v)), labels: g.labels.x });
      const b = dragging ? null : binAt(g, p.x, p.y);
      if (b) tipOut = { line: binTip(fmtAxis(inv(s, b.lo)), fmtAxis(inv(s, b.hi)), b.n) };
    } else {
      const r = rowValueAt(g, p.y);
      if (!r || p.x < g.x0 || p.x > g.x1) return null;
      lines.push({ x1: p.x, y1: p.y, x2: g.x0, y2: p.y });
      pills.push({ axis: 'y', at: p.y, pos: g.x0, text: fmtAxis(inv(s, r.v)), labels: g.labels.y });
      const slot = dragging ? null : slotAt(g, p.x, p.y);
      const st = slot != null ? m.groups?.find((q) => q.code === slot) : null;
      const i = hoverI;
      const u = dragging ? null : unitAt(g, m, p.x, p.y);
      if (i >= 0 && pointRows) tipOut = { head: barcode ? (code?.i === i ? code.text : '…') : undefined, rows: pointRows(i) };
      else if (u)
        tipOut = {
          rows: splitRows(
            { name: groupName, value: input.group?.categories[u.group] ?? String(u.group) },
            { name: splitName, value: input.split?.categories[u.level] ?? String(u.level), code: u.level },
            u.unit.n,
            fmtAxis(inv(s, u.unit.q50)),
          ),
        };
      else if (st) tipOut = { line: groupReadout(groupName, input.group?.categories[st.code] ?? String(st.code), fmtAxis(inv(s, st.q50)), st.n) };
    }
    return { lines, pills, tip: tipOut };
  });

  $effect(() => () => clearTimeout(holdT));

  /** Draw the plot on a 2D context at `scale` (the PNG export), the area w × h CSS px. */
  export function paint(ctx: CanvasRenderingContext2D, pw: number, ph: number, scale: number, t: PlotTheme) {
    if (model) drawDist(ctx, model, pw, ph, scale, { hist, bins, gkind, highlight, band, cells, theme: t, right: 0, color });
  }
</script>

<div class="wrap" class:scroll={!!input.group} class:dim bind:this={wrap}>
  <canvas
    bind:this={cv}
    aria-label={label}
    aria-describedby={groupsText ? `${uid}-groups` : undefined}
    class:sel={!!onrange}
    class:pick={overCat}
    title={overCat && tip ? tip : undefined}
    style="width:{w}px;height:{ch}px"
    onpointerdown={down}
    onpointermove={move}
    onpointerleave={() => {
      overCat = false;
      tip = '';
      if (!drag && !inspecting) pointer = null;
    }}
    onpointerup={up}
    onpointercancel={up}
    onlostpointercapture={up}
  ></canvas>
  {#if ring && readout}
    <span class="ring" aria-hidden="true" style="left:{ring.x}px;top:{ring.y}px"></span>
  {/if}
  {#if readout}
    <HoverReadout w={Math.max(w, 1)} h={Math.max(ch, 1)} {pointer} lines={readout.lines} pills={readout.pills} tip={readout.tip} />
  {:else if tapped}
    <HoverReadout w={Math.max(w, 1)} h={Math.max(ch, 1)} pointer={tapped} lines={[]} pills={[]} tip={{ line: tapped.text }} />
  {/if}
  {#if groupsText}<span id="{uid}-groups" class="visually-hidden" data-groups-desc>{groupsText}</span>{/if}
</div>

<style>
  .wrap {
    position: absolute;
    inset: 0;
    overflow: hidden;
  }
  .wrap.scroll {
    overflow-x: hidden;
    overflow-y: auto;
    scrollbar-gutter: stable;
  }
  .wrap.dim {
    opacity: 0.6;
  }
  canvas {
    display: block;
  }
  canvas.sel {
    cursor: crosshair;
    touch-action: none;
  }
  canvas.pick {
    cursor: pointer;
  }
  .ring {
    position: absolute;
    width: 8px;
    height: 8px;
    margin: -5px 0 0 -5px;
    border: 2px solid var(--sc-ink);
    border-radius: 50%;
    pointer-events: none;
  }
</style>
