<!-- A cell plot (Plot.dc.html): caption "<data> colored by <color> · N cells", the toolbar (Lasso select, Box select,
     Pan, Reset view, Pin: a new view, or on a changed restored tab Update or New view; Save menu: PNG at the Views dpi or
     SVG), axis titles, the scatter and the legend (categories with counts: hover highlights one, a click selects its
     cells with the modifiers as a drag; or a color bar with min and max).
     Fetches positions and colors for its controls (plotData caches them per dataset state); while a step runs it
     keeps what it shows and fetches once Python is free. Not built: Focus (no focus mode yet).
     `geneY`: the Gene Expression step's plot ("CD3E vs total_counts", see plots.exprControls): the gene on y, not
     pinnable.
     Selection (state/selection, the chip above the plot): Lasso and Box select are toggles (2D); while one is on a drag
     draws the shape instead of panning and the cells inside it (data coordinates, the positions shown) become the
     selection; the tool stays on, Pan or the button again turns it off. Escape drops a shape being dragged, else clears
     the selection. In 2D cells outside the selection are grey and small (withUse, as Guided Pseudotime's "not used");
     Guided Pseudotime's cell use preview wins over it; in 1D the selected cells are drawn ink.
     Modifiers (HANDOFF "Selection modifiers", plot/selKeys), the same on 2D shapes, 1D ranges and 1D group labels and
     across views: plain replaces the drawn parts, Shift adds, Alt subtracts, Ctrl (⌘ on Mac) intersects; filter cards
     stay. While one is held over a plot that takes a selection: a badge by the pointer ("+", "−", "∩") and the hint
     pill reads "Add to selection" etc. (idle: "Drag to select · Shift add · Alt subtract · Ctrl intersect"). Subtract or
     intersect with nothing selected does nothing ("No selection to change" for a moment). After a release a live region
     says "Added 340 cells · 2,680 selected". 3D has no selection drag, so no modifiers there (zoom: the wheel,
     middle-drag or a pinch). The toolbar's selection mode menu (Replace / Add / Remove / Overlap, state/selMode) sets
     the op of the next drag, 1D range, group label or legend click when no modifier is held, then goes back to Replace;
     the toolbar names the mode meanwhile.
     Dimensions (controls.n_dimensions): 2D the scatter; 3D three components of an embedding (WebGL, Scatter3D: drag
     rotates, Shift+drag pans, the wheel zooms; Lasso and Box select "2D only"); 1D one variable's distribution
     (Dist1D: histogram or density, or violins or strips grouped by a column, its groups the legend; dragging along the
     value axis selects a range of cells; grouped, a click on a group's label selects its category; Escape clears it).
     Strips take a Color by (dist.color): the group (no legend: the axis names the groups), none (plain points), or the
     2D plot's color (a column or a gene in its layer, read as the 2D plot reads it), encoded as the 2D plot encodes it
     (same category colors and draw order; the legend or color bar on the right); hover: barcode, group, value, color.
     Violins take a Split by (dist.split): the levels in the category colors with their legend on the right; a click on
     a legend row selects that level (with the modifiers); hover: group, level, n, median.
     Legend (keyboard shortcuts decision 2026-12-20, with or without Split by): hovering (or focusing) a row highlights
     its category (the others grey); a click selects its cells (the column the legend shows), Shift adds, Alt removes,
     Mod (⌘ on Mac, Ctrl elsewhere) keeps the overlap, as a drag. The NA row works the same on the cells without a
     value (lit in ink while highlighted), which sclab takes as isna. Violins draw no missing value: there
     hovering the NA row changes nothing and its tooltip says so (a click still selects).
     The caption line under the axes (designer 2026-12-15): on the left, muted, how to use 1D, 3D and the 2D selection
     tools ("Drag to select · …"); on the right the notes of values a scale leaves out ("120 cells ≤ 0 not shown · use
     Log (x+1)", "120 cells ≤ 0 shown as NA"); short of room the hint truncates first.
     The main plot draws Guided Pseudotime's path and fitted curve over the cells, and while a path is being drawn the
     drawing toolbar (LayoutB drawing mode: Clear, Abandon, Finish) with the drag drawing instead of panning (in 2D;
     the selection tools are off meanwhile).
     Guided Pseudotime's previews (pseudotime.cellUse, while its panel is in view and the plot shows Order's embedding):
     cells outside the Cells selection (a category, or a selection snapshot) small and grey behind the others, selected
     cells outside Principal curve's fit subset (a category or a snapshot) at 35%, the cells colored by the initial
     order ("colored by initial order (preview)", a 0 to 1 bar: cyclic for a closed order, viridis for an open one;
     cells without an order grey and small), and the corner legend "Fit · Ordered · Not used".
     A Keep / Drop slot's Show on plot (keepDropPreview, while its panel is open): on the main plot in 2D the cells its
     run leaves as usual, the others grey and small as the selection draws them (it wins over the selection, not over
     Guided Pseudotime's cell use), and the hint "Preview · 71 cells stay". -->
<script lang="ts">
  import { scoreColumns } from '../../state/geneSetSteps.svelte';
  import { fmtCount } from '../../nb';
  import type { PlotColor } from '../../backend';
  import type { CameraState } from '../../plot/camera3d';
  import { gradient } from '../../plot/colormaps';
  import { countFinite, countIn, groupTip, rangeLabel } from '../../plot/dist1d';
  import type { DistInput } from '../../plot/dist1dDraw';
  import { encode, fmtValue, withUse } from '../../plot/encode';
  import { colorRowOf, stripColor, stripRows } from '../../plot/stripColor';
  import { catMedians, dimmedCats, type CatMedian } from '../../plot/catLabels';
  import { fileSafe, savePng, saveSvg, type FigureSpec } from '../../plot/exportFigure';
  import { extent } from '../../plot/dist1d';
  import { bandRange, cellsInShape, drawnToData, inBox, inRange, invertMask, isWholeRange, outlineOn, catPick, pickTip, type DrawnShape, type SelOp } from '../../plot/select';
  import { embedColumn } from '../../plot/embedRange';
  import { inv, type AxisScale } from '../../plot/scale';
  import { catLabel, colorNaNote, droppedNote, footNotes, NA_CAT, NA_VALUE, NA_VIOLINS_TIP, scaleSuffix } from '../../plot/scaleText';
  import type { ReadoutRow } from './HoverReadout.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { BADGE, HINT_HELD, hintIdle, legendPick, liveText, modeLabel, NO_SEL_TO_CHANGE, opOf, SEL_MODE_TEXT, SEL_MODES, type ModKeys } from '../../plot/selKeys';
  import { selMode } from '../../state/selMode.svelte';
  import { fmtInt } from '../../state/clock.svelte';
  import {
    colorRequest,
    coordsRequest,
    distRequest,
    exprRequest,
    plotData,
    ZOOM_PENDING,
    type ColorRequest,
    type CoordsRequest,
    type DistRequest,
    type Positions,
    type Values,
  } from '../../state/plotData.svelte';
  import { axisIndex, basisName, componentName, dimsOf, distOf, embeddings, MAIN, plots, stripColorOf, varName, varParts, type PlotControls } from '../../state/plots.svelte';
  import { selection, summaryOf, type Applied, type RangeShape, type SclabShape } from '../../state/selection.svelte';
  import { ORDER_COLUMN, pseudotime, type CellUse, type UseSpec } from '../../state/pseudotime.svelte';
  import { previewHint } from '../../state/keepDrop';
  import { splitLimit } from '../../state/genes';
  import { keepDropPreview } from '../../state/keepDropPreview.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { toErrorInfo } from '../../state/runtime.svelte';
  import NeedsLoad from '../workspace/NeedsLoad.svelte';
  import { steps } from '../../state/steps.svelte';
  import { toasts } from '../../state/toasts.svelte';
  import { ui } from '../../state/ui.svelte';
  import { sameState, views } from '../../state/views.svelte';
  import { viewLinks } from '../../state/viewLinks.svelte';
  import { VIEW_LINK_TEXT } from '../../state/viewLink';
  import type { View } from '../../plot/render';
  import { readTheme } from '../../plot/colormaps';
  import { pathKey } from '../../util/keys';
  import { plotDrawn } from '../../plot/firstDraw';
  import { keysText, withKeys } from '../../util/shortcuts';
  import Icon from '../Icon.svelte';
  import Dist1D from './Dist1D.svelte';
  import Scatter from './Scatter.svelte';
  import Scatter3D from './Scatter3D.svelte';
  import { geneLabels } from '../../state/geneLabels.svelte';
  import { viewerLayers } from '../../viewer/layers.svelte';
  import LayerBlock from '../viewer/LayerBlock.svelte';

  let {
    tabId,
    controls,
    highlight,
    name,
    geneY = false,
  }: { tabId: string; controls: PlotControls; highlight: number[]; name: string; geneY?: boolean } = $props();

  const memo = $derived(plotData.zoomOf(tabId));

  /** Guided Pseudotime on the main plot: the path being drawn, the drawn path, the fitted curve */
  const isMain = $derived(tabId === MAIN);
  const drawing = $derived(isMain && !!pseudotime.drawing);
  let drawbar = $state<HTMLDivElement>();
  // toasts rise above the drawing pill (as above the floating job card)
  $effect(() => {
    const el = drawbar;
    if (!drawing || !el) return;
    const at = () => (ui.toastCeil = el.getBoundingClientRect().top);
    at();
    const ro = new ResizeObserver(at);
    ro.observe(el.parentElement ?? el);
    window.addEventListener('resize', at);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', at);
      ui.toastCeil = null;
    };
  });

  /** what the plot shows: 1D, 2D or 3D (a path is drawn in 2D; the expression plot is 2D) */
  const dims = $derived(geneY || drawing ? '2D' : dimsOf(controls));
  const is1 = $derived(dims === '1D');
  const is3 = $derived(dims === '3D');

  const overlays = $derived(isMain && dims === '2D' ? pseudotime.overlays(controls) : []);
  const pathTag = $derived(isMain && dims === '2D' ? pseudotime.tag(controls) : '');
  /** Guided Pseudotime's cell use on the main plot (previews), null: none */
  const use = $derived<CellUse | null>(isMain && dims === '2D' && !geneY ? pseudotime.cellUse(controls) : null);

  /** PNG resolution: the Views tab's (requirements §4.8: 50–1200, default 200; 100 = as on screen). */
  const DPI = $derived(views.dpi);
  /** the caption line under the axes (hint, notes), px */
  const FOOT = 20;
  /** the plot's box inside the figure (Plot.dc.html: inset 52px 8px 28px 28px; 1D 40px at the bottom), above the
   *  caption line */
  const BOX = $derived({ l: 28, t: 52, r: 8, b: (is1 ? 40 : 28) + FOOT });
  /** legend rows drawn at most (the rest: "N more") */
  const LEGEND_MAX = 300;

  const creq = $derived(geneY ? exprRequest(controls) : coordsRequest(controls));
  // colored by the initial order (Color by order): obs["drawn_path"] instead of the plot's color
  const kreq = $derived<ColorRequest | null>(use?.order ? { column: ORDER_COLUMN } : colorRequest(controls));
  const dreq = $derived(is1 ? distRequest(controls) : null);
  const ckey = $derived(JSON.stringify(creq));
  const kkey = $derived(JSON.stringify(kreq));
  const dkey = $derived(dreq ? JSON.stringify(dreq) : '');
  /** the viewer tier: a gene drawn here has no layer to be read from (Layers) */
  const layerBlock = $derived.by(() => {
    if (is1) {
      const r = dreq && !('missing' in dreq) ? dreq : null;
      const g = r && 'gene' in r.values ? r.values : r?.color && 'gene' in r.color ? r.color : null;
      return g ? viewerLayers.block(g.layer) : null;
    }
    if (geneY) return controls.gene ? viewerLayers.block(controls.gene.layer) : null;
    return kreq && 'gene' in kreq ? viewerLayers.block(kreq.layer) : null;
  });

  interface Shown {
    pos: Positions;
    color: PlotColor | null;
    /** the color asked for could not be read ("gene 'XIST' missing") */
    colorError: string;
  }
  /** 1D: the variable's values and the group column's categories */
  interface Shown1 {
    values: Values;
    group: Extract<PlotColor, { kind: 'categorical' }> | null;
    groupError: string;
    /** strips colored by a column or a gene */
    color: PlotColor | null;
    colorError: string;
    /** violins: the Split by column */
    split: Extract<PlotColor, { kind: 'categorical' }> | null;
    key: string;
  }
  let shown = $state.raw<Shown | null>(null);
  let shown1 = $state.raw<Shown1 | null>(null);
  /** violins: the Split by as read is over the limits (a text column the summary has no count for): the plot area's
   *  message, nothing drawn */
  let splitMsg = $state('');
  let error = $state('');
  let loading = $state(false);
  let seq = 0;

  const firstLine = (e: unknown) => toErrorInfo(e).message.split('\n')[0];

  const failed = (n: number) => (e: unknown) => {
    if (n !== seq) return;
    loading = false;
    const info = toErrorInfo(e);
    if (info.type !== 'Stopped') {
      error = firstLine(e);
      shown = null;
      shown1 = null;
      splitMsg = '';
      plotDrawn.fail();
    }
  };

  // fetch for the controls and the dataset state; while a step runs, Python is busy: keep what is shown
  $effect(() => {
    const id = plotData.dataId();
    if (layerBlock) {
      seq++;
      loading = false;
      shown = null;
      shown1 = null;
      error = '';
      return;
    }
    if (dkey) {
      const r = JSON.parse(dkey) as DistRequest | { missing: string };
      if ('missing' in r || !id) {
        seq++;
        loading = false;
        shown1 = null;
        splitMsg = '';
        error = '';
        return;
      }
      if (steps.busy) return;
      const n = ++seq;
      loading = true;
      splitMsg = '';
      const group = r.group
        ? plotData.color(id, { column: r.group }).then((c) => ({ c: c.kind === 'categorical' ? c : null, e: '' }), (e) => ({ c: null, e: firstLine(e) }))
        : Promise.resolve({ c: null, e: '' });
      const scol = r.color ? plotData.color(id, r.color).then((c) => ({ c, e: '' }), (e) => ({ c: null, e: firstLine(e) })) : Promise.resolve({ c: null, e: '' });
      const split = r.split
        ? plotData.color(id, { column: r.split }).then((c) => ({ c: c.kind === 'categorical' ? c : null, e: '' }), (e) => ({ c: null, e: firstLine(e) }))
        : Promise.resolve({ c: null, e: '' });
      Promise.all([plotData.values(id, r.values), group, scol, split]).then(([values, g, k, sp]) => {
        if (n !== seq) return;
        splitMsg = g.c && sp.c ? splitLimit(g.c.categories.length, sp.c.categories.length) : '';
        shown1 = splitMsg ? null : { values, group: g.c, groupError: g.e || sp.e, color: k.c, colorError: k.e, split: sp.c, key: JSON.stringify(r.values) };
        error = '';
        loading = false;
      }, failed(n));
      return;
    }
    const r = JSON.parse(ckey) as CoordsRequest | { missing: string };
    const k = JSON.parse(kkey) as ColorRequest | null;
    if ('missing' in r || !id) {
      seq++;
      loading = false;
      shown = null;
      error = '';
      return;
    }
    if (steps.busy) return;
    const n = ++seq;
    loading = true;
    const color = k ? plotData.color(id, k).then((c) => ({ c, e: '' }), (e) => ({ c: null, e: firstLine(e) })) : Promise.resolve({ c: null, e: '' });
    Promise.all([plotData.positions(id, r), color]).then(([pos, col]) => {
      if (n !== seq) return;
      shown = { pos, color: col.c, colorError: col.e };
      error = '';
      loading = false;
    }, failed(n));
  });

  // the categorical columns of the cell use (Cells, the fit subset): their codes, per dataset state
  const colOf = (u: UseSpec | null | undefined) => (u && 'column' in u ? u.column : null);
  const useCols = $derived(JSON.stringify([colOf(use?.cells), colOf(use?.fit)]));
  let useCodes = $state.raw<{ id: number; cols: Record<string, PlotColor> }>({ id: 0, cols: {} });
  $effect(() => {
    const id = plotData.dataId();
    const cols = (JSON.parse(useCols) as (string | null)[]).filter((c): c is string => !!c);
    if (!id || !cols.length || steps.busy) return;
    let live = true;
    Promise.all(cols.map((col) => plotData.color(id, { column: col }).then((c) => [col, c] as const, () => null))).then((rs) => {
      if (live) useCodes = { id, cols: Object.fromEntries(rs.filter((r) => !!r)) };
    });
    return () => {
      live = false;
    };
  });
  /** 1 per cell in `spec`'s categories of its column, or in its selection snapshot (null: not known) */
  function maskOf(spec: UseSpec | null | undefined, n: number): Uint8Array | null {
    if (spec && 'mask' in spec) return spec.mask.length === n ? spec.mask : null;
    if (!spec || useCodes.id !== plotData.dataId()) return null;
    const c = useCodes.cols[spec.column];
    if (!c || c.kind !== 'categorical' || c.codes.length !== n) return null;
    const on = new Set(spec.values);
    const keep = c.categories.map((x) => on.has(x));
    const m = new Uint8Array(n);
    for (let i = 0; i < n; i++) m[i] = c.codes[i] !== c.na_code && keep[c.codes[i]] ? 1 : 0;
    return m;
  }

  /** its own derived: a recolor keeps the same positions, so Scatter keeps its hover index */
  const pos = $derived(shown?.pos ?? null);
  /** zoom is kept per controls and per positions: other data (a new dataset, a rerun step) fits again */
  const viewKey = $derived(pos ? `${ckey}|${pos.n}|${pos.x_range}|${pos.y_range}${pos.z_range ? `|${pos.z_range}` : ''}` : ckey);
  /** the initial order as colors (0 to 1, reversed for an Open order whose Start at flipped since the preview) */
  const orderColor = $derived.by((): PlotColor | null => {
    const c = shown?.color ?? null;
    if (!use?.order || c?.kind !== 'numeric' || c.column !== ORDER_COLUMN) return null;
    return { ...c, values: use.order.flip ? c.values.map((v) => 1 - v) : c.values, range: [0, 1], n_nan: 0 };
  });
  const color = $derived(orderColor ?? shown?.color ?? null);
  const isGene = $derived(color?.kind === 'numeric' && !!color.gene);
  const scale = $derived(orderColor && use?.order ? use.order.scale : isGene ? (controls.gene?.colorscale ?? 'Oryel') : (controls.colorscale ?? 'viridis'));
  const emphasize = $derived(controls.emphasize_values && !orderColor);
  /** a numeric color's scale on the colormap (not the initial order's 0 to 1) */
  const colorTf = $derived<AxisScale>(orderColor ? 'linear' : controls.scale_color);
  /** the legend row under the pointer (or focused): its category highlighted while there */
  let hoverCat = $state<number | null>(null);
  /** the highlight drawn: the hovered legend row, else the tab's (a dot plot's group label) */
  const hl = $derived(hoverCat != null ? [hoverCat] : highlight);
  const encBase = $derived(
    shown ? encode(shown.pos.n, color, { highlight: orderColor ? [] : hl, colorscale: scale, emphasize, gene: isGene, scale: colorTf, highOnTop: !isGene || controls.high_on_top !== false }) : null,
  );
  /** the cell use over the colors: not used (outside Cells, no order) small and grey behind, outside the fit subset faded */
  const encUse = $derived.by(() => {
    const e = encBase;
    if (!e || !shown || !use) return null;
    const n = shown.pos.n;
    const sel = maskOf(use.cells, n);
    const fit = maskOf(use.fit, n);
    const ov = orderColor?.kind === 'numeric' ? orderColor.values : null;
    if (!sel && !fit && !ov) return null;
    let unused: Uint8Array | null = null;
    if (sel || ov) {
      unused = new Uint8Array(n);
      for (let i = 0; i < n; i++) unused[i] = (sel && !sel[i]) || (ov && Number.isNaN(ov[i])) ? 1 : 0;
    }
    let faded: Uint8Array | null = null;
    if (fit) {
      faded = new Uint8Array(n);
      for (let i = 0; i < n; i++) faded[i] = !unused?.[i] && !fit[i] ? 1 : 0;
    }
    return withUse(e, unused, faded);
  });
  /** the shared selection (2D): cells outside it grey and small as GP's "not used" (withUse); GP's cell use wins */
  const selCur = $derived(selection.current);
  const unselected = $derived(selCur ? invertMask(selCur.mask) : null);
  /** a Keep / Drop slot's preview on the main 2D plot: the cells that would go (null: none) */
  const kdPrev = $derived(isMain && dims === '2D' && !geneY && !drawing ? keepDropPreview.active : null);
  const kdGone = $derived(kdPrev && shown && kdPrev.mask.length === shown.pos.n ? invertMask(kdPrev.mask) : null);
  const kdHint = $derived(kdGone && kdPrev ? previewHint(kdPrev.kept) : '');
  const enc = $derived.by(() => {
    if (encUse) return encUse;
    const e = encBase;
    if (e && kdGone && kdGone.length === e.n) return { ...withUse(e, kdGone, null), sel: true };
    if (!e || !unselected || dims !== '2D' || unselected.length !== e.n) return e;
    return { ...withUse(e, unselected, null), sel: true };
  });

  // ---------------------------------------------------------------- category labels (docs/contracts/plot-tab.md §4)

  /** "Labels on plot": a categorical color's names at the median of its cells (40 categories at most); not over the
   *  initial order, a gene, 1D or the expression plot */
  const medians = $derived.by((): CatMedian[] => {
    const c = shown?.color;
    if (!controls.labels_on_plot || !shown || orderColor || geneY || is1 || c?.kind !== 'categorical') return [];
    const p = shown.pos;
    return catMedians(c.codes, c.categories, c.na_code, p.x, p.y, is3 ? (p.z ?? null) : null);
  });
  /** the labels with their dimming: in 2D, a category with no selected cell dims like its points */
  const catLabels = $derived.by((): (CatMedian & { dim: boolean })[] => {
    const c = shown?.color;
    if (!medians.length || c?.kind !== 'categorical') return [];
    const unused = dims === '2D' && !encUse ? (kdGone ?? unselected) : null;
    const dim = dimmedCats(c.codes, c.na_code, c.categories.length, unused && unused.length === c.codes.length ? unused : null);
    return medians.map((m) => ({ ...m, dim: dim[m.k] }));
  });

  // ---------------------------------------------------------------- 1D

  const dist = $derived(distOf(controls));
  const width = $derived(embeddings(dataset.summary).find((o) => o.key === controls.data_key)?.width ?? 0);
  const grouped = $derived(is1 && !!shown1?.group);
  /** violins split by a second column (its categories) */
  const splitC = $derived(grouped && dist.gkind === 'violin' && dist.split ? (shown1?.split ?? null) : null);
  const distInput = $derived<DistInput | null>(
    shown1
      ? {
          values: shown1.values.values,
          scale: shown1.values.scale,
          group: shown1.group ? { codes: shown1.group.codes, categories: shown1.group.categories } : null,
          split: splitC ? { codes: splitC.codes, categories: splitC.categories } : null,
        }
      : null,
  );
  /** 1D grouped: the groups as a categorical legend (category colors, highlight as in 2D) */
  const genc = $derived(shown1?.group ? encode(shown1.group.codes.length, shown1.group, { highlight: hl, colorscale: 'viridis', emphasize: false, gene: false }) : null);
  /** strips: what colors the points ('group', 'none', 'obs:<column>', 'gene:<gene>') */
  const strip = $derived(grouped && dist.gkind === 'strip');
  const stripBy = $derived(stripColorOf(dist));
  /** strips colored by a column or a gene (not the group, not none) */
  const stripColored = $derived(strip && stripBy !== 'group' && stripBy !== 'none');
  const scolor = $derived(stripColored ? (shown1?.color ?? null) : null);
  /** strips: the points' colors and draw order (encoded as the 2D plot encodes its color) and their legend */
  const sc = $derived(
    strip && shown1?.group
      ? stripColor(shown1.values.values.length, stripBy, shown1.group, scolor, { highlight: hl, colormap: dist.colormap ?? null, scale: dist.color_scale ?? null })
      : null,
  );
  const senc = $derived(sc?.enc ?? null);
  /** violins split: the levels as a categorical legend (category colors; a click selects a level) */
  const spenc = $derived(splitC ? encode(splitC.codes.length, splitC, { highlight: [], colorscale: 'viridis', emphasize: false, gene: false }) : null);
  /** the 1D legend: the groups (violins), the levels (split violins), the strips' color (a column or a gene), else none */
  const lenc1 = $derived(strip ? (sc?.legend ?? null) : (spenc ?? genc));
  const varShort = $derived(varName(controls.data_key, dist.v, width, (g) => geneLabels.short(g)));
  const valueOf = (v: { label: string; gene?: string; layerLabel?: string }) => (v.gene ? `${geneLabels.short(v.gene)} · ${v.layerLabel}` : v.label);
  const valueLabel = $derived((shown1 ? valueOf(shown1.values) || varShort : varShort) + (shown1 ? scaleSuffix(shown1.values.scale) : ''));
  /** the range selected on this variable, while it alone is the shared selection */
  const range = $derived(
    is1 && shown1 && memo.range?.key === shown1.key && isWholeRange(selCur, memo.range.shape) ? memo.range : null,
  );
  // a remembered range the selection no longer holds as a part (replaced, cleared elsewhere) is forgotten, so no later
  // selection can bring its band back
  $effect(() => {
    const r = memo.range;
    if (r && !selCur?.shapes.some((s) => s.shape === r.shape)) memo.range = null;
  });
  /** 1D: the selected cells, drawn ink */
  const cells1 = $derived(is1 && selCur && shown1 && selCur.mask.length === shown1.values.values.length ? selCur.mask : null);

  /** A dragged range combined with the selection by `op`: "as code" on an obs column. */
  function setRange(lo: number, hi: number, op: SelOp = 'set') {
    const s = shown1;
    if (!s) return;
    const v = s.values.values;
    const text = rangeLabel(varShort, lo, hi, s.values.scale);
    const p = varParts(dist.v);
    // the ends back in the variable's own units (sclab's between on the column)
    const un = (a: number) => inv(s.values.scale, a);
    const ex = extent(v);
    const nan = countFinite(v) < v.length;
    const shape: RangeShape = { type: 'range', column: p?.t === 'obs' ? p.name : null, lo: un(lo), hi: un(hi), text, ext: ex ? [un(ex[0]), un(ex[1])] : null, nan };
    const basis = basisName(controls.data_key);
    const why = shape.column ? undefined : p?.t === 'gene' ? 'gene range' : basis === 'PCA' ? 'PC range' : `${basis} range`;
    if (applied(selection.apply({ op, shape, on: varShort, exact: !!shape.column, why }, inRange(v, lo, hi)), op))
      memo.range = { key: s.key, lo, hi, n: countIn(v, lo, hi), total: countFinite(v), text, shape };
  }

  /** A group's label clicked (grouped 1D): its category combined with the selection by `op` (as code: isin). */
  function setCat(code: number, op: SelOp, level = false) {
    const g = level ? splitC : shown1?.group;
    const column = level ? dist.split : dist.group;
    if (!g || !column) return;
    pickCat(column, g, code, op);
  }

  /** Category `code` of `column` (its codes `g`) combined with the selection by `op` (as code: isin). */
  function pickCat(column: string, g: Extract<PlotColor, { kind: 'categorical' }>, code: number, op: SelOp) {
    const bool = dataset.summary?.obs.find((o) => o.name === column)?.kind === 'bool';
    const p = catPick(column, g, code, bool);
    if (p) applied(selection.apply({ op, shape: p.shape, on: column, exact: true }, p.cells), op);
    else selMode.done();
  }

  /** What the categorical legend shows: the column and its codes (a click selects its categories), null when it isn't an
   *  obs column's categories (a strip's group colors, the initial order). */
  const legendCats = $derived.by((): { column: string; g: Extract<PlotColor, { kind: 'categorical' }> } | null => {
    if (is1) {
      if (strip) return stripBy.startsWith('obs:') && scolor?.kind === 'categorical' ? { column: stripBy.slice(4), g: scolor } : null;
      if (splitC && dist.split) return { column: dist.split, g: splitC };
      return shown1?.group && dist.group ? { column: dist.group, g: shown1.group } : null;
    }
    const c = color;
    return !orderColor && c?.kind === 'categorical' && c.column ? { column: c.column, g: c } : null;
  });
  /** violins draw no cell without a value: the legend's NA row has nothing to highlight */
  const naNotDrawn = $derived(grouped && !strip);
  /** A legend row under the pointer or focused. */
  function hoverRow(k: number) {
    if (k !== NA_CAT || !naNotDrawn) hoverCat = k;
  }
  // another legend: no row is under the pointer any more
  $effect(() => {
    void legendTitle;
    hoverCat = null;
  });

  /** A legend row clicked: its category's cells (NA_CAT: the cells without a value), combined as a drag (Shift adds,
   *  Alt removes, Mod keeps the overlap; no modifier: the selection mode). */
  function legendClick(code: number, e: MouseEvent) {
    const l = legendCats;
    if (!l) return;
    const bool = dataset.summary?.obs.find((o) => o.name === l.column)?.kind === 'bool';
    const p = legendPick(l.column, l.g, code, e, { mode: selMode.mode, bool });
    if (p) applied(selection.apply({ op: p.op, shape: p.shape, on: l.column, exact: true }, p.cells), p.op);
    else selMode.done();
  }

  /** The tooltip over a group's label: "Select leiden = 3", with " · 412 of 1,180 selected" once part of the group is in */
  function catTip(code: number, sel: { n: number; of: number } | null): string {
    const g = shown1?.group;
    if (!g || !dist.group || code >= g.categories.length) return '';
    return groupTip(pickTip(dist.group, catLabel(g.categories[code], g.n_na > 0)), sel);
  }

  function clearSelection() {
    memo.range = null;
    selection.clear();
  }

  // ---------------------------------------------------------------- labels

  const meta = $derived(controls.data_key === 'metadata');
  /** the axes' scales as plotted (embeddings and the gene axis: Linear) */
  const scales = $derived<[AxisScale, AxisScale]>('missing' in creq ? ['linear', 'linear'] : creq.scale);
  /** obs scatters draw axis ticks; embeddings keep their axis titles only */
  const ticks = $derived<{ scales: [AxisScale, AxisScale] } | null>(meta ? { scales } : null);
  const title = $derived(
    is1
      ? varShort || 'none'
      : geneY
        ? `${geneLabels.short(controls.selected_axes_2)} vs ${controls.selected_axes_1}`
        : meta
          ? `${controls.selected_axes_1} × ${controls.selected_axes_2}`
          : basisName(controls.data_key),
  );
  const axisTitle = (key: string, sc: AxisScale) => {
    if (meta) return `${geneY && key === controls.selected_axes_2 ? geneLabels.short(key) : key}${scaleSuffix(sc)}`;
    const i = axisIndex(controls.data_key, key, width);
    return i >= 0 ? componentName(controls.data_key, i) : key;
  };
  const axes3 = $derived<[string, string, string]>([axisTitle(controls.selected_axes_1, 'linear'), axisTitle(controls.selected_axes_2, 'linear'), axisTitle(controls.selected_axes_3, 'linear')]);
  const xLabel = $derived(
    is1 ? (grouped ? (dist.group ?? '') : valueLabel) : is3 ? '' : axisTitle(controls.selected_axes_1, scales[0]),
  );
  const yLabel = $derived(
    is1 ? (grouped ? valueLabel : dist.hist === 'density' ? 'Density' : 'Cells') : is3 ? '' : axisTitle(controls.selected_axes_2, scales[1]),
  );
  /** the color as the caption names it: "<gene> · <layer>", the column, or "none" */
  const colorLabel = $derived.by(() => {
    if (is1) return dist.group ?? '';
    if (orderColor) return 'initial order (preview)';
    const c = color;
    if (c?.kind === 'numeric' && c.gene) return `${geneLabels.short(c.gene)} · ${c.layer_label ?? c.layer ?? 'X'}`;
    if (c) return c.column ?? '';
    const k = kreq;
    return k ? ('gene' in k ? geneLabels.short(k.gene) : k.column) : 'none';
  });
  /** "colored by", "grouped by", or nothing (1D ungrouped) */
  const capMid = $derived(is1 ? (grouped ? 'grouped by' : '') : 'colored by');
  const legendTitle = $derived(
    is1
      ? stripColored
        ? stripBy.startsWith('gene:')
          ? geneLabels.short(stripBy.slice(5))
          : stripBy.slice(stripBy.indexOf(':') + 1)
        : splitC
          ? (dist.split ?? '')
          : (dist.group ?? '')
      : orderColor
        ? 'initial order'
        : color?.kind === 'numeric' && color.gene
          ? geneLabels.short(color.gene)
          : // a Gene sets column: its label ("% Mitochondrial", enrichment-mock.md "Plot tab")
            (scoreColumns().find((g) => g.col === color?.column)?.label ?? color?.column ?? ''),
  );
  const USE_LABELS = { fit: 'Fit', ordered: 'Ordered', unused: 'Not used' } as const;
  const nCells = $derived(is1 ? (shown1 ? fmtInt(shown1.values.values.length) : '') : shown ? fmtInt(shown.pos.n) : '');
  const legend = $derived(is1 ? (lenc1?.legend ?? { kind: 'none' as const }) : (enc?.legend ?? { kind: 'none' as const }));
  const vmin = $derived(legend.kind === 'continuous' ? fmtValue(legend.min) : '');
  const vmax = $derived(legend.kind === 'continuous' ? fmtValue(legend.max) : '');
  const catItems = $derived(legend.kind === 'categorical' ? legend.items.filter((it) => it.count > 0) : []);
  const missing = $derived(is1 ? (dreq && 'missing' in dreq ? dreq.missing : splitMsg) : 'missing' in creq ? creq.missing : '');
  const has = $derived(is1 ? !!shown1 : !!shown);
  const note = $derived(missing || error || (!has && steps.busy ? 'Waiting for step' : ''));
  // nothing to plot, only the reason: no plot will draw (a failed read says so itself, `failed`)
  $effect(() => {
    if (missing && plotData.dataId()) plotDrawn.fail();
  });
  const aria = $derived(
    is1
      ? grouped
        ? `${dist.gkind === 'strip' ? 'Strip plot' : 'Violin plot'} of ${valueLabel} by ${dist.group}`
        : `${dist.hist === 'density' ? 'Density' : 'Histogram'} of ${valueLabel}`
      : `${is3 ? `${title} 3D, ${axes3.join(' × ')}` : title}, colored by ${colorLabel}`,
  );
  const subError = $derived(is1 ? shown1?.groupError || (stripColored ? shown1?.colorError : '') || '' : (shown?.colorError ?? ''));
  /** cells a scale leaves out (one count across both axes): "120 cells ≤ 0 not shown · use Log (x+1)" */
  const dropNote = $derived.by(() => {
    if (is1) return shown1 ? droppedNote(shown1.values.dropped, shown1.values.scale) : '';
    if (is3 || !shown) return '';
    return droppedNote(shown.pos.dropped ?? 0, scales.includes('log') ? 'log' : 'log1p');
  });
  /** cells the color scale leaves out, drawn NA grey: "120 cells ≤ 0 shown as NA" */
  const colorNote = $derived(legend.kind === 'continuous' ? colorNaNote(legend.scaled ?? 0, legend.tf ?? 'linear') : '');
  /** the caption line's right side */
  const notes = $derived(footNotes(dropNote, colorNote));

  // ---------------------------------------------------------------- hover readout

  /** the tooltip's color row: the column (or gene) and the cell's category with its swatch, or its value */
  function colorRow(i: number): ReadoutRow | null {
    const c = color;
    return c && !orderColor ? colorRowOf(c, i, (g) => geneLabels.short(g)) : null;
  }

  /** strips: the hover card's rows of cell i: the group, the value (its own units), the color (none with Color by Group:
   *  the group row says it) */
  function pointRows(i: number): ReadoutRow[] {
    const s1 = shown1;
    if (!s1?.group || !dist.group) return [];
    return stripRows(i, { name: dist.group, color: s1.group }, { name: varShort, raw: s1.values.raw }, scolor, (g) => geneLabels.short(g));
  }

  /** barcodes of hovered cells, per dataset state (obs.table's index, one row) */
  let codes = new Map<number, Promise<string>>();
  let codesFor = 0;
  function barcode(i: number): Promise<string> {
    const id = plotData.dataId();
    if (id !== codesFor) {
      codes = new Map();
      codesFor = id;
    }
    let p = codes.get(i);
    if (p) return p;
    // Python is busy while a step runs: no barcode then
    if (steps.busy) return Promise.reject(new Error('busy'));
    p = runtime.backend.call('obs.table', { offset: i, limit: 1, columns: [] }).then((t) => String(t.rows[0]?.[0] ?? ''));
    p.catch(() => codes.delete(i));
    codes.set(i, p);
    if (codes.size > 2000) codes.delete(codes.keys().next().value!);
    return p;
  }

  // ---------------------------------------------------------------- layout

  let figW = $state(0);
  let figH = $state(0);
  let legendW = $state(0);
  let toolsW = $state(0);
  /** an inspector tab floating over the plot: the legend moves left of it (LayoutB legendInset) */
  const inset = $derived(ui.inspCollapsed && ui.peek ? ui.inspW : 0);
  const reserve = $derived(legend.kind === 'none' ? 0 : legendW + 8);

  let scatter = $state<ReturnType<typeof Scatter>>();
  let scatter3 = $state<ReturnType<typeof Scatter3D>>();
  let dist1 = $state<ReturnType<typeof Dist1D>>();
  let boxW = $state(0);
  let boxH = $state(0);

  // ---------------------------------------------------------------- toolbar

  let menu = $state<'' | 'save' | 'pin' | 'mode'>('');
  /** the selection mode menu's keys beside each choice (the modifier that does the same) */
  const MODE_KEYS: Record<SelOp, string> = { set: '', add: 'Shift', sub: 'Alt', and: 'Mod' };

  // ---- Lasso and Box select (2D): a toggle each; while one is on, a drag draws it instead of panning (it stays on
  // for the next shape). Off while a path is being drawn.
  let tool = $state<'lasso' | 'box' | null>(null);
  const selOff = $derived(is3 || drawing || !has);
  const selTool = $derived(dims === '2D' && !drawing ? tool : null);
  const toolTip = (name: string, key: string) =>
    is3
      ? `${name} · 2D only`
      : drawing
        ? `${name} · off while drawing`
        : tool === key
          ? `${name} · ${keysText('Shift+drag')} adds · ${keysText('Alt+drag')} subtracts · ${keysText('Mod+drag')} intersects`
          : name;

  /** A lasso or box drawn on the scatter: its cells on the positions shown, as an sclab filter_rows shape. */
  /** the selection's box / lasso shapes drawn on this plot (same embedding and axes, or the same obs columns): kept as
   *  outlines (Plot.dc.html drawSel) */
  const outlines = $derived.by(() => {
    const r = creq;
    if (!selCur || dims !== '2D' || 'missing' in r) return [];
    const axes = meta || geneY ? { basis: undefined, dims: [String(r.x), String(r.y)] } : { basis: r.data_key, dims: [Number(r.x), Number(r.y)] };
    const out: { op: SelOp; kind: 'lasso' | 'box'; pts: [number, number][] }[] = [];
    for (const s of selCur.shapes) {
      const sh = s.shape;
      if (sh.type !== 'box' && sh.type !== 'lasso') continue;
      if ((sh.basis ?? undefined) !== axes.basis || String(sh.dims[0]) !== String(axes.dims[0]) || String(sh.dims[1]) !== String(axes.dims[1])) continue;
      // shapes are kept in data units: onto these axes' scales
      out.push({ op: s.op, kind: sh.type, pts: outlineOn(sh, scales) });
    }
    // the embedding ranges of the cards on these axes: a box (both axes) or a band (one: its far side is off the plot)
    if (embedAxes && !('missing' in r)) {
      const far = 1e9;
      const edge = (dim: number): [number, number] | null => {
        const c = selCur.filters.find((f) => f.column === embedColumn(r.data_key, dim));
        if (!c) return null;
        const f = c.filter;
        return 'between' in f ? [f.between[0], f.between[1]] : 'ge' in f ? [f.ge, far] : 'le' in f ? [-far, f.le] : null;
      };
      const x = edge(Number(r.x));
      const y = edge(Number(r.y));
      if (x || y) out.push({ op: 'set', kind: 'box', pts: [[(x ?? [-far, far])[0], (y ?? [-far, far])[0]], [(x ?? [-far, far])[1], (y ?? [-far, far])[1]]] });
    }
    return out;
  });
  /** an embedding in 2D: a box or an axis drag there makes range filters on its coordinates */
  const embedAxes = $derived(dims === '2D' && !meta && !geneY && !drawing && !('missing' in creq));
  /** any 2D plot: an axis drag in the margin selects a range on that axis (the axes are numeric: an obs column, a gene or
   *  an embedding coordinate; `coordsRequest` leaves categorical columns out) */
  const bandAxes = $derived(dims === '2D' && !drawing && !('missing' in creq));

  function onSelect(d: DrawnShape, op: SelOp) {
    const s = shown;
    const r = creq;
    if (!s || 'missing' in r) return;
    const sc = r.scale;
    const axes = (meta || geneY ? { dims: [String(r.x), String(r.y)] as [string, string] } : { basis: r.data_key, dims: [Number(r.x), Number(r.y)] as [number, number] });
    // the shape in data units: a box on scaled axes is still a box of values (sclab's code takes it); a lasso's edges
    // bend off the axes it was drawn on, so it stays a mask there
    const dd = drawnToData(d, sc);
    const shape: SclabShape = 'x' in dd ? { type: 'box', ...axes, x: dd.x, y: dd.y } : { type: 'lasso', ...axes, ...dd };
    const raw = s.pos.raw ?? { x: s.pos.x, y: s.pos.y };
    const cells = cellsInShape(shape, raw, s.pos, sc);
    if (embedAxes) {
      const dm = [Number(r.x), Number(r.y)] as [number, number];
      // a box on an embedding is two range filters (Ctrl/⌘: narrows what is selected); Shift and Alt need a shape
      if (shape.type === 'box' && (op === 'set' || op === 'and')) {
        applied(selection.applyRanges(r.data_key, dm, { x: shape.x, y: shape.y }, extOf(s), cells, op), op);
        return;
      }
      if (op === 'add' || op === 'sub') foldRanges(r.data_key, dm, s, title);
    }
    const why = r.gene_y ? 'gene on an axis' : shape.type === 'lasso' && shape.scales ? 'log axes' : undefined;
    applied(selection.apply({ op, shape, on: title, exact: !why, why }, cells), op);
  }

  /** the plot's axes' ends (the embedding's min and max per axis) */
  const extOf = (s: Shown) => ({ x: s.pos.x_range, y: s.pos.y_range });

  /** Ranges on these axes before a Shift / Alt drag: they become the box they make, so the union or subtraction has a
   *  shape to combine with (the Select tab then shows the box as a shape, recorded as a cell mask). */
  function foldRanges(basis: string, dm: [number, number], s: Shown, on: string) {
    const box = selection.rangeBox(basis, dm, extOf(s));
    if (!box) return;
    const shape: SclabShape = { type: 'box', basis, dims: dm, x: box.x, y: box.y };
    const cells = inBox(s.pos.x, s.pos.y, box.x[0], box.x[1], box.y[0], box.y[1]);
    selection.foldRanges(basis, dm, { op: 'set', shape, on, exact: true }, cells);
  }

  /** A drag along an axis (the margin): one range filter on that coordinate; Shift / Alt take it as a box over the
   *  whole other axis. */
  function onBand(axis: 'x' | 'y', lo: number, hi: number, op: SelOp) {
    const s = shown;
    const r = creq;
    if (!s || 'missing' in r || !bandAxes) return;
    const x = axis === 'x';
    if (!embedAxes) {
      // obs columns or a gene on the axes: a range on that variable, as a 1D plot's range is recorded (an obs column
      // between, exact; a gene a mask); all four ops go through the selection as for a box
      const gene = !x && !!r.gene_y;
      const name = gene ? geneLabels.short(String(r.y)) : String(x ? r.x : r.y);
      const raw = s.pos.raw ?? { x: s.pos.x, y: s.pos.y };
      const b = bandRange({ column: gene ? null : String(x ? r.x : r.y), name, scale: r.scale[x ? 0 : 1], lo, hi, raw: x ? raw.x : raw.y });
      applied(selection.apply({ op, shape: b.shape, on: title, exact: !gene, why: gene ? 'gene on an axis' : undefined }, b.cells), op);
      return;
    }
    const dm: [number, number] = [Number(r.x), Number(r.y)];
    const ext = extOf(s);
    const cells = inRange(x ? s.pos.x : s.pos.y, lo, hi);
    if (op === 'set' || op === 'and') {
      applied(selection.applyRanges(r.data_key, dm, x ? { x: [lo, hi], y: null } : { x: null, y: [lo, hi] }, ext, cells, op), op);
      return;
    }
    const ex = x ? ext.y : ext.x;
    if (!ex) return;
    const box = x ? { x: [lo, hi] as [number, number], y: ex } : { x: ex, y: [lo, hi] as [number, number] };
    foldRanges(r.data_key, dm, s, title);
    const shape: SclabShape = { type: 'box', basis: r.data_key, dims: dm, ...box };
    applied(selection.apply({ op, shape, on: title, exact: true }, inBox(s.pos.x, s.pos.y, box.x[0], box.x[1], box.y[0], box.y[1])), op);
  }

  // ---------------------------------------------------------------- selection modifiers

  /** the op the keys held ask for (from the latest key or pointer event) */
  let heldOp = $state<SelOp>('set');
  /** the pointer over the plot box (box px), for the badge */
  let pointer = $state<{ x: number; y: number } | null>(null);
  /** "No selection to change" shows for a moment */
  let noSel = $state(false);
  let noSelT: ReturnType<typeof setTimeout> | undefined;
  /** the live message after a release */
  let liveMsg = $state('');
  // a cleared selection drops the last message (no stale "Added …" for screen readers)
  $effect(() => {
    if (!selCur) liveMsg = '';
  });
  /** the plot takes a selection now: 2D with Lasso or Box on, or 1D */
  const accepts = $derived(has && !drawing && ((dims === '2D' && !!selTool) || is1));
  /** the op a selection action takes now: the keys held, else the toolbar's mode */
  const effOp = $derived<SelOp>(heldOp !== 'set' ? heldOp : selMode.mode);
  const hintLine = $derived(noSel ? NO_SEL_TO_CHANGE : effOp !== 'set' ? HINT_HELD[effOp] : hintIdle());
  const badge = $derived(accepts && pointer && effOp !== 'set' ? BADGE[effOp] : '');

  function keys(e: ModKeys) {
    heldOp = opOf(e);
  }

  function boxMove(e: PointerEvent) {
    keys(e);
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  /** after selection.apply: the live message, or "No selection to change" (nothing to subtract from or intersect
   *  with); true if it applied */
  function applied(r: Applied | null, op: SelOp): boolean {
    // the selection mode is for one action
    selMode.done();
    if (!r) {
      if (op === 'sub' || op === 'and') {
        noSel = true;
        clearTimeout(noSelT);
        noSelT = setTimeout(() => (noSel = false), 1500);
      }
      return false;
    }
    liveMsg = liveText(r.op, r.before, r.after);
    return true;
  }
  $effect(() => () => clearTimeout(noSelT));

  // ---- Pin (HANDOFF "Pinned views"): a new view; on a tab restored from a view and changed since, a menu: update that
  // view or pin a new one; on an unchanged restored tab, disabled.

  /** a restored view's zoom, set before the data was known: adopted once positions arrive (before Scatter mounts) */
  $effect.pre(() => {
    if (pos && memo.key === ZOOM_PENDING) memo.key = viewKey;
  });

  const link = $derived.by(() => {
    const t = plots.tabs.find((x) => x.id === tabId);
    return t?.kind === 'color' ? (t.view ?? null) : null;
  });
  /** the view this tab shows, if it still exists */
  const linked = $derived(link ? views.view(link.id) : undefined);
  const zoomNow = $derived(dims === '2D' ? ((memo.view as View | null) ?? null) : null);
  const camNow = $derived(is3 ? ((memo.cam as CameraState | null) ?? null) : null);
  const changed = $derived(!!link && !sameState(controls, zoomNow, link.base, camNow));
  const pinOff = $derived(!!views.locked || geneY || !has || (!!linked && !changed));
  const pinTip = $derived(views.locked ? views.locked : geneY ? "Can't pin · gene on an axis" : !has ? 'Nothing to pin' : linked && !changed ? `Same as ${linked.spec.name}` : 'Pin view');

  function pinState() {
    const snap = dims === '2D' ? scatter?.snapshot() : null;
    const c = color;
    return {
      controls: { ...controls, gene: controls.gene ? { ...controls.gene } : null, dist: controls.dist ? { ...controls.dist } : null },
      zoom: zoomNow,
      camera: camNow,
      size: [figW, figH] as [number, number],
      markerPx: snap?.diameter ?? 0,
      layer: c?.kind === 'numeric' && c.gene ? (c.layer ?? null) : null,
    };
  }

  function pinClick() {
    if (pinOff) return;
    if (linked) {
      menu = menu === 'pin' ? '' : 'pin';
      return;
    }
    menu = '';
    views.pin(pinState(), link ? tabId : null);
  }

  function pinChoose(update: boolean) {
    menu = '';
    if (update && linked) views.update(linked.id, pinState(), tabId);
    else views.pin(pinState(), tabId);
  }

  function docDown(e: PointerEvent) {
    if (menu && !(e.target as HTMLElement | null)?.closest?.('[data-plot-menu]')) menu = '';
  }
  function docKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && menu) {
      e.preventDefault();
      menu = '';
      return;
    }
    const typing = !!(e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]');
    if (typing) return;
    // a lasso or box being dragged: Escape drops it
    if (e.key === 'Escape' && scatter?.cancelSelect()) {
      e.preventDefault();
      return;
    }
    // drawing a path: Escape abandons, a plain Enter finishes (not on a field, button or link; Mod+Enter is the step's
    // Run and is left alone: no preventDefault, so StepPanel doesn't depend on this handler's order)
    if (drawing) {
      const a = pathKey(e, pseudotime.vertices);
      if (a === 'abandon') {
        e.preventDefault();
        pseudotime.abandon();
      } else if (a === 'finish') {
        e.preventDefault();
        pseudotime.finish();
      }
      return;
    }
    // Escape clears the selection (the 1D range too), unless a menu, a dialog or a peeking inspector takes it
    if (e.key === 'Escape' && selCur && !e.defaultPrevented && !ui.peek && !ui.catOpen) {
      if (document.querySelector('[role="menu"], [role="listbox"], [role="dialog"], dialog[open]')) return;
      e.preventDefault();
      clearSelection();
    }
  }

  function resetView() {
    if (is3) scatter3?.resetView();
    else if (dims === '2D') scatter?.resetView();
  }

  /** 1D and 3D: the plot as drawn at `scale` (CSS size of the box) */
  function raster(scale: number): FigureSpec['raster'] | null {
    if (is3) return scatter3?.capture(scale) ?? null;
    if (!is1 || !dist1 || !boxW || !boxH) return null;
    const cv = document.createElement('canvas');
    cv.width = Math.round(boxW * scale);
    cv.height = Math.round(boxH * scale);
    const ctx = cv.getContext('2d');
    if (!ctx) return null;
    dist1.paint(ctx, boxW, boxH, scale, readTheme(document.body));
    return { canvas: cv, w: boxW, h: boxH };
  }

  async function save(kind: 'png' | 'svg') {
    menu = '';
    const file = fileSafe(name);
    const common = { w: figW, h: figH, box: { l: BOX.l, t: BOX.t }, title, colorLabel, nCells, xLabel, yLabel, legendTitle, vmin, vmax, capMid };
    let spec: FigureSpec;
    if (dims === '2D') {
      const snap = scatter?.snapshot();
      if (!snap?.theme || !shown || !enc) return;
      spec = { ...common, rect: snap.rect, view: snap.view, diameter: snap.diameter, opacity: snap.opacity, theme: snap.theme, x: shown.pos.x, y: shown.pos.y, enc, ticks: ticks?.scales ?? null, labels: snap.labels };
    } else {
      if (kind === 'svg') return;
      const r = raster(DPI / 100);
      if (!r) return;
      const e = is3 ? enc : lenc1;
      spec = {
        ...common,
        rect: { l: 0, t: 0, w: r.w, h: r.h },
        view: { x0: 0, x1: 1, y0: 0, y1: 1 },
        diameter: 0,
        opacity: 1,
        theme: readTheme(document.body),
        x: new Float32Array(0),
        y: new Float32Array(0),
        enc: e ?? encode(0, null, { highlight: [], colorscale: 'viridis', emphasize: false, gene: false }),
        ticks: null,
        raster: r,
      };
    }
    toasts.push('info', kind === 'png' ? `Download started · ${file}.png · ${DPI}\u00a0dpi` : `Download started · ${file}.svg`);
    try {
      if (kind === 'png') await savePng(file, spec, DPI);
      else saveSvg(file, spec);
    } catch (e) {
      toasts.push('error', `Can't save figure · ${firstLine(e)}`);
    }
  }

  const pct = (n: number, total: number) => (total ? ((n / total) * 100).toFixed(1) : '0.0');
</script>

<svelte:document onpointerdown={docDown} onkeydown={docKey} />
<svelte:window onkeydown={keys} onkeyup={keys} onblur={() => (heldOp = 'set')} />

<figure class="fig" bind:clientWidth={figW} bind:clientHeight={figH} style="--legend-inset:{inset}px;--tools-w:{toolsW}px">
  <figcaption class="cap">
    <strong class="title mono">{title}</strong>
    {#if capMid}
      <span>{capMid}</span>
      <strong class="mono color">{colorLabel}</strong>
    {/if}
    {#if nCells}<span><span class="ink sc-num">{nCells}</span>&nbsp;cells</span>{/if}
    {#if subError}<span class="warn"><NeedsLoad message={subError} /></span>{/if}
  </figcaption>

  <div
    class="box"
    style="inset:{BOX.t}px {BOX.r}px {BOX.b}px {BOX.l}px"
    bind:clientWidth={boxW}
    bind:clientHeight={boxH}
    onpointermove={boxMove}
    onpointerdown={keys}
    onpointerleave={() => (pointer = null)}
    role="presentation"
  >
    {#if is1}
      {#if distInput}
        <Dist1D
          bind:this={dist1}
          input={distInput}
          hist={dist.hist}
          bins={dist.bins}
          gkind={dist.gkind}
          highlight={strip ? [] : splitC ? (hoverCat != null ? [hoverCat] : []) : hl}
          color={strip ? senc : null}
          pointRows={strip ? pointRows : null}
          {barcode}
          band={range ? [range.lo, range.hi] : null}
          cells={cells1}
          right={reserve}
          dim={loading}
          label={aria}
          groupName={dist.group ?? ''}
          splitName={splitC ? (dist.split ?? '') : ''}
          hover={controls.enable_hover_info}
          onrange={setRange}
          oncat={grouped ? setCat : undefined}
          {catTip}
        />
      {/if}
    {:else if is3}
      {#if pos?.z && enc}
        <Scatter3D
          bind:this={scatter3}
          x={pos.x}
          y={pos.y}
          z={pos.z}
          {enc}
          labels={axes3}
          markerSize={controls.marker_size}
          right={reserve}
          aspect={controls.aspect_equal ? 'equal' : 'cube'}
          hover={controls.enable_hover_info}
          {viewKey}
          label={aria}
          valueName={color ? legendTitle : ''}
          dim={loading}
          {memo}
          catLabels={catLabels}
        />
      {/if}
    {:else if pos && enc}
      <Scatter
        bind:this={scatter}
        {pos}
        {enc}
        markerSize={controls.marker_size}
        opacity={controls.marker_opacity}
        equal={controls.aspect_equal}
        hover={controls.enable_hover_info}
        {viewKey}
        right={reserve}
        dim={loading}
        {ticks}
        label={aria}
        axisNames={meta || geneY ? [controls.selected_axes_1, geneY ? geneLabels.short(controls.selected_axes_2) : controls.selected_axes_2] : null}
        colorRow={color && !orderColor ? colorRow : null}
        {barcode}
        {memo}
        {overlays}
        ondraw={drawing ? (pts) => pseudotime.addStroke(pts) : null}
        select={selTool}
        onselect={onSelect}
        {outlines}
        axisBands={bandAxes}
        onband={onBand}
        catLabels={catLabels}
      />
    {/if}
    {#if badge && pointer}
      <!-- the selection modifier's badge by the pointer (HANDOFF "Selection modifiers") -->
      <span class="badge" aria-hidden="true" style="left:{pointer.x + 12}px;top:{pointer.y + 12}px">{badge}</span>
    {/if}
  </div>
  <div class="visually-hidden" role="status" aria-live="polite">{liveMsg}</div>

  <div class="tools" role="toolbar" aria-label="Plot tools" bind:clientWidth={toolsW}>
    {#if !is1}
      <button
        type="button"
        data-sc="btn-icon"
        class="tb"
        class:on={selTool === 'lasso'}
        aria-label={is3 ? 'Lasso select · 2D only' : 'Lasso select'}
        aria-pressed={selTool === 'lasso'}
        title={toolTip('Lasso select', 'lasso')}
        disabled={selOff}
        onclick={() => (tool = tool === 'lasso' ? null : 'lasso')}
      >
        <Icon name="lasso" size={16} />
      </button>
      <button
        type="button"
        data-sc="btn-icon"
        class="tb"
        class:on={selTool === 'box'}
        aria-label={is3 ? 'Box select · 2D only' : 'Box select'}
        aria-pressed={selTool === 'box'}
        title={toolTip('Box select', 'box')}
        disabled={selOff}
        onclick={() => (tool = tool === 'box' ? null : 'box')}
      >
        <Icon name="square-dashed" size={16} />
      </button>
    {/if}
    <!-- the selection mode (the Alt-free way to combine): the next selection action only, then Replace -->
    <span class="menuwrap" data-plot-menu="1">
      <button
        type="button"
        data-sc="btn-icon"
        class="tb"
        class:text={selMode.mode !== 'set'}
        class:on={selMode.mode !== 'set'}
        class:open={menu === 'mode'}
        data-sel-mode={selMode.mode}
        aria-label={selMode.mode === 'set' ? SEL_MODE_TEXT.button : `${SEL_MODE_TEXT.button} · ${modeLabel(selMode.mode)}`}
        aria-haspopup="menu"
        aria-expanded={menu === 'mode'}
        title={SEL_MODE_TEXT.tip(selMode.mode)}
        disabled={!has || drawing}
        onclick={() => (menu = menu === 'mode' ? '' : 'mode')}
      >
        <Icon name="combine" size={16} />{#if selMode.mode !== 'set'}{modeLabel(selMode.mode)}{/if}
      </button>
      {#if menu === 'mode'}
        <div class="menu" role="menu" aria-label={SEL_MODE_TEXT.button}>
          {#each SEL_MODES as m (m.op)}
            <button
              type="button"
              data-sc="row"
              role="menuitemradio"
              aria-checked={selMode.mode === m.op}
              class="item mode"
              data-sel-mode-item={m.op}
              onclick={() => {
                menu = '';
                selMode.set(m.op);
              }}
            >
              <span class="ck">{#if selMode.mode === m.op}<Icon name="check" size={14} />{/if}</span>
              <span class="ml">{m.label}</span>
              {#if MODE_KEYS[m.op]}<kbd>{keysText(MODE_KEYS[m.op])}</kbd>{/if}
            </button>
          {/each}
        </div>
      {/if}
    </span>
    <button
      type="button"
      data-sc="btn-icon"
      class="tb"
      class:on={dims === '2D' && !selTool}
      aria-label="Pan"
      title={is3 ? 'Pan · Shift+drag' : is1 ? 'Pan · 2D and 3D' : 'Pan · drag · scroll to zoom'}
      aria-pressed={dims === '2D' && !selTool}
      disabled={is1}
      onclick={() => (tool = null)}
    >
      <Icon name="move" size={16} />
    </button>
    <button type="button" data-sc="btn-icon" class="tb" aria-label="Reset view" title="Reset view" disabled={is1} onclick={resetView}>
      <Icon name="rotate-ccw" size={16} />
    </button>
    <span class="sep" aria-hidden="true"></span>
    <span class="menuwrap" data-plot-menu="1">
      <button
        type="button"
        data-sc="btn-icon"
        class="tb text"
        class:open={menu === 'pin'}
        aria-label="Pin view"
        aria-haspopup={linked ? 'menu' : undefined}
        aria-expanded={linked ? menu === 'pin' : undefined}
        aria-disabled={pinOff}
        title={pinTip}
        onclick={pinClick}
      >
        <Icon name="pin" size={16} />Pin
      </button>
      {#if menu === 'pin' && linked && !pinOff}
        <div class="menu" role="menu" aria-label="Pin view">
          <button type="button" data-sc="row" role="menuitem" class="item" onclick={() => pinChoose(true)}>Update {linked.spec.name}</button>
          <button type="button" data-sc="row" role="menuitem" class="item" onclick={() => pinChoose(false)}>New view</button>
        </div>
      {/if}
    </span>
    {#if !geneY}
      <!-- Copy link: this view (and a selection rule) as a link to the app (viewLinks) -->
      <button
        type="button"
        data-sc="btn-icon"
        class="tb"
        data-copy-link="plot"
        aria-label={VIEW_LINK_TEXT.copy}
        aria-disabled={viewLinks.off ? true : undefined}
        title={viewLinks.off || VIEW_LINK_TEXT.copy}
        onclick={() => {
          menu = '';
          if (viewLinks.off) return;
          void viewLinks.copy({ kind: 'plot', controls });
        }}
      >
        <Icon name="link" size={16} />
      </button>
    {/if}
    <span class="menuwrap" data-plot-menu="1">
      <button
        type="button"
        data-sc="btn-icon"
        class="tb"
        class:open={menu === 'save'}
        aria-label="Save figure"
        title="Save figure"
        aria-haspopup="menu"
        aria-expanded={menu === 'save'}
        disabled={!has}
        onclick={() => (menu = menu === 'save' ? '' : 'save')}
      >
        <Icon name="download" size={16} />
      </button>
      {#if menu === 'save'}
        <div class="menu" role="menu" aria-label="Save figure">
          <button type="button" data-sc="row" role="menuitem" class="item" onclick={() => save('png')}>PNG · {DPI}&nbsp;dpi</button>
          <button
            type="button"
            data-sc="row"
            role="menuitem"
            class="item"
            aria-disabled={dims !== '2D'}
            title={dims !== '2D' ? 'SVG · 2D only' : undefined}
            onclick={() => dims === '2D' && save('svg')}>SVG{dims !== '2D' ? ' · 2D only' : ''}</button
          >
        </div>
      {/if}
    </span>
  </div>

  {#if drawing}
    <div class="drawframe" aria-hidden="true"></div>
    <div class="drawbar" bind:this={drawbar} role="toolbar" aria-label="Drawing a path">
      <Icon name="pen" size={14} style="color:var(--sc-ink-2)" />
      <span class="drawtitle">Drawing · drag on the plot</span>
      <span class="drawsep" aria-hidden="true"></span>
      <button
        type="button"
        class="btn btn-sm"
        data-sc="btn-primary"
        disabled={pseudotime.vertices < 3}
        title={pseudotime.vertices < 3 ? 'Drag on the plot first' : withKeys('Finish', 'enter')}
        onclick={() => pseudotime.finish()}>Finish</button
      >
      <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled={!pseudotime.vertices} onclick={() => pseudotime.clear()}>Clear</button>
      <button type="button" class="btn btn-sm" data-sc="btn-secondary" title={withKeys('Abandon', 'close')} onclick={() => pseudotime.abandon()}>Abandon</button>
    </div>
  {:else if pathTag}
    <span class="ptag">{pathTag}</span>
  {/if}

  {#if has}
    <!-- the caption line under the axes: the hint (1D range drag, horizontal for a histogram or density, vertical for
         groups; 3D rotate; 2D with Lasso or Box on: the modifiers, the modifier line reads what is held in ink, medium)
         on the left, muted, truncating first; the notes on the right -->
    <div class="foot" style="height:{FOOT}px">
      {#if kdHint && !use}
        <div class="hint" role="status">
          <Icon name="eye" size={14} />
          <span class="phead">{kdHint}</span>
        </div>
      {:else if is1 || is3 || accepts}
        <div class="hint" role="status">
          <Icon name={is3 ? 'rotate-3d' : is1 ? (grouped ? 'move-vertical' : 'move-horizontal') : selTool === 'box' ? 'square-dashed' : 'lasso'} size={14} />
          {#if is3}
            <span class="phead">Drag to rotate</span>
            <span>{keysText('Shift+drag')} to pan · scroll or middle-drag to zoom</span>
          {:else}
            {#if is1}
              {#if range}
                <span class="phead"><span class="sc-num">{fmtCount(range.n, 'cell')} ({pct(range.n, range.total)}%)</span> · {range.text}</span>
              {:else if selCur}
                <span class="phead"><span class="sc-num">{fmtCount(selCur.count, 'cell')} ({pct(selCur.count, selCur.total)}%)</span> · {summaryOf(selCur)}</span>
              {:else}
                <span class="phead">No selection</span>
              {/if}
            {/if}
            <span class:held={noSel || effOp !== 'set'}>{hintLine}</span>
            {#if is1 && selCur}
              <button type="button" data-sc="btn-icon" class="pillx" aria-label="Clear selection" title={withKeys('Clear selection', 'close')} onclick={clearSelection}>
                <Icon name="x" size={14} />
              </button>
            {/if}
          {/if}
        </div>
      {/if}
      {#if notes}<span class="dropped">{notes}</span>{/if}
    </div>
  {/if}

  {#if has && (xLabel || yLabel)}
    <span class="xlab">{xLabel}</span>
    <span class="ylab">{yLabel}</span>
  {/if}

  {#snippet legendRow(k: number, label: string, count: number, color: string, off: boolean)}
    <button
      type="button"
      data-sc="btn-ghost"
      class="lrow"
      class:off
      data-legend-cat={k}
      disabled={!legendCats}
      title={!legendCats ? undefined : k === NA_CAT && naNotDrawn ? NA_VIOLINS_TIP : pickTip(legendCats.column, k === NA_CAT ? null : label)}
      onpointerenter={() => hoverRow(k)}
      onpointerleave={() => hoverCat === k && (hoverCat = null)}
      onfocus={() => hoverRow(k)}
      onblur={() => hoverCat === k && (hoverCat = null)}
      onclick={(e) => legendClick(k, e)}
    >
      <span class="sw" aria-hidden="true" style="background:{color}"></span>
      <span class="llabel">{label}</span>
      <span class="lcount">{fmtInt(count)}</span>
    </button>
  {/snippet}

  {#if legend.kind === 'categorical'}
    <div class="legend cat" bind:clientWidth={legendW} role="group" aria-label="Legend · {legendTitle}">
      <strong class="ltitle mono">{legendTitle}</strong>
      {#each catItems.slice(0, LEGEND_MAX) as it (it.k)}
        {@render legendRow(it.k, it.label, it.count, it.on ? `var(--sc-cat-${it.slot + 1})` : 'var(--sc-plot-na)', !it.on)}
      {/each}
      {#if catItems.length > LEGEND_MAX}<span class="lmore sc-num">{fmtInt(catItems.length - LEGEND_MAX)} more</span>{/if}
      {#if legend.na}
        {@render legendRow(NA_CAT, NA_VALUE, legend.na, 'var(--sc-plot-na)', legend.highlighted && !hl.includes(NA_CAT))}
      {/if}
    </div>
  {:else if legend.kind === 'continuous'}
    <div class="legend num" bind:clientWidth={legendW} role="group" aria-label="Color scale · {legendTitle} · {vmin} to {vmax}">
      <div class="bar" aria-hidden="true" style="background:{gradient(legend.scale)}"></div>
      <div class="ends"><span>{vmax}</span><span>{vmin}</span></div>
      {#if legend.na}
        <span class="na"><span class="sw" aria-hidden="true" style="background:var(--sc-plot-na)"></span>NA · {fmtInt(legend.na)}</span>
      {/if}
    </div>
  {/if}

  {#if use?.legend.length && has}
    <!-- Guided Pseudotime's cell use (Cells, the fit subset, cells without an order) -->
    <div class="uselegend" role="group" aria-label="Cell use">
      {#each use.legend as k (k)}
        <span class="urow"><span class="udot {k}" class:dim={k === 'ordered' && use.legend.includes('fit')} aria-hidden="true"></span>{USE_LABELS[k]}</span>
      {/each}
    </div>
  {/if}

  {#if layerBlock}
    <div class="blocked"><LayerBlock block={layerBlock} /></div>
  {:else if note || (!has && loading)}
    <p class="note" class:danger={!!error && !missing}>{#if note}<NeedsLoad message={note} />{:else}Loading{/if}</p>
  {/if}
</figure>

<style>
  .fig {
    position: relative;
    flex: 1 1 auto;
    margin: 0;
    width: 100%;
    height: 100%;
    min-height: 0;
    box-sizing: border-box;
    background: var(--sc-plot-bg);
    font-size: var(--sc-fs-md);
    color: var(--sc-ink);
    overflow: hidden;
  }
  .box {
    position: absolute;
  }
  .mono {
    font-family: var(--sc-font-mono);
  }
  .cap {
    position: absolute;
    /* a wrapped line stays readable over the 3D canvas, which is opaque */
    z-index: 1;
    top: var(--sc-s-3);
    left: var(--sc-s-4);
    /* clear of the toolbar (its measured width) and of a peeking inspector */
    right: calc(var(--sc-s-2) + var(--tools-w, 252px) + var(--sc-s-3) + var(--legend-inset, 0px));
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-2);
    flex-wrap: wrap;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    pointer-events: none;
  }
  .title {
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    letter-spacing: var(--sc-tracking-tight);
    color: var(--sc-ink);
  }
  .color {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
  }
  .ink {
    color: var(--sc-ink);
  }
  .warn {
    color: var(--sc-warn-ink);
  }
  .dropped {
    color: var(--sc-muted);
  }
  .tools {
    position: absolute;
    top: var(--sc-s-2);
    /* left of a peeking inspector, like the legend; wraps rather than overflowing a narrow plot */
    right: calc(var(--sc-s-2) + var(--legend-inset, 0px));
    max-width: calc(100% - 2 * var(--sc-s-2) - var(--legend-inset, 0px));
    z-index: 4;
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    align-items: center;
    gap: var(--sc-s-1);
    padding: var(--sc-s-1);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
  }
  .tb {
    box-sizing: border-box;
    width: var(--sc-h-md);
    height: var(--sc-h-md);
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-md);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--sc-s-1);
    cursor: pointer;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    line-height: 1;
    background: transparent;
    color: var(--sc-ink-2);
  }
  .tb.text {
    width: auto;
    padding: 0 var(--sc-s-2) 0 6px;
  }
  .tb.on {
    background: var(--sc-ink);
    color: var(--sc-on-accent);
  }
  .tb.open {
    background: var(--sc-surface-sunk);
  }
  .tb:disabled,
  .tb[aria-disabled='true'] {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  /* a labelled one (Pin): the disabled fill too, so it reads as off */
  .tb.text[aria-disabled='true'] {
    background: var(--sc-surface-2);
  }
  .sep {
    align-self: stretch;
    width: 1px;
    background: var(--sc-line-soft);
    margin: var(--sc-s-1) 0;
  }
  .menuwrap {
    position: relative;
    display: flex;
  }
  .menu {
    position: absolute;
    z-index: 20;
    top: calc(100% + var(--sc-s-2));
    right: 0;
    min-width: 176px;
    box-sizing: border-box;
    padding: var(--sc-s-1);
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
  }
  .item {
    display: block;
    width: 100%;
    box-sizing: border-box;
    min-height: var(--sc-h-row);
    padding: 0 var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    cursor: pointer;
    text-align: left;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: var(--sc-h-row);
    color: var(--sc-ink);
    white-space: nowrap;
  }
  .drawframe {
    position: absolute;
    inset: 0;
    border: 2px dashed var(--sc-overlay);
    border-radius: var(--sc-r-lg);
    pointer-events: none;
    z-index: 3;
  }
  .drawbar {
    position: absolute;
    z-index: 5;
    /* a pill at the bottom center of the plot: clear of the plot toolbar (top) and toasts (bottom right); only the
       pill takes the pointer, so drawing reaches right up to it */
    bottom: 36px;
    left: 50%;
    transform: translateX(-50%);
    max-width: calc(100% - 32px);
    height: 32px;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    flex-wrap: nowrap;
    white-space: nowrap;
    gap: var(--sc-s-1);
    padding: 0 var(--sc-s-1) 0 var(--sc-s-3);
    background: var(--sc-surface);
    color: var(--sc-ink);
    border: 1px solid var(--sc-line);
    border-radius: 999px;
    box-shadow: var(--sc-shadow-2, 0 2px 8px rgb(0 0 0 / 0.12));
    font-size: var(--sc-fs-sm);
    pointer-events: auto;
  }
  .drawbar .btn {
    height: 24px;
    border-radius: 999px;
  }
  .drawsep {
    width: 1px;
    align-self: stretch;
    margin: 6px var(--sc-s-1);
    background: var(--sc-line);
  }
  .drawtitle {
    font-weight: var(--sc-fw-semibold);
    margin-right: var(--sc-s-1);
  }
  .ptag {
    position: absolute;
    left: 44px;
    bottom: 60px;
    z-index: 2;
    box-sizing: border-box;
    height: 24px;
    padding: 0 var(--sc-s-2);
    display: inline-flex;
    align-items: center;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
    pointer-events: none;
  }
  .foot {
    position: absolute;
    z-index: 2;
    left: var(--sc-s-4);
    right: calc(var(--sc-s-2) + var(--legend-inset, 0px));
    bottom: 2px;
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
    min-width: 0;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    white-space: nowrap;
    pointer-events: none;
  }
  /* the hint: left, muted; it gives way to the notes (truncates first) */
  .hint {
    flex: 0 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    overflow: hidden;
  }
  .hint > :global(svg) {
    flex: 0 0 auto;
  }
  .hint > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .hint > span:not(.phead) {
    flex: 0 100 auto;
  }
  .hint .held {
    color: var(--sc-ink);
    font-weight: var(--sc-fw-medium);
  }
  .foot .dropped {
    flex: 0 0 auto;
    margin-left: auto;
  }
  .badge {
    position: absolute;
    z-index: 4;
    box-sizing: border-box;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    border: 1px solid var(--sc-line-soft);
    background: var(--sc-surface);
    color: var(--sc-ink);
    font-size: 12px;
    line-height: 14px;
    font-weight: var(--sc-fw-semibold);
    text-align: center;
    pointer-events: none;
    user-select: none;
  }
  .phead {
    flex: 0 1 auto;
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .pillx {
    flex: 0 0 auto;
    pointer-events: auto;
    box-sizing: border-box;
    width: 20px;
    height: 20px;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-muted);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .item.mode {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .item.mode .ck {
    flex: 0 0 14px;
    display: inline-flex;
  }
  .item.mode .ml {
    flex: 1 1 auto;
  }
  .item.mode kbd {
    font-family: var(--sc-font-mono);
    font-size: 11px;
    color: var(--sc-muted);
  }
  .item[aria-disabled='true'] {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .xlab {
    position: absolute;
    bottom: calc(var(--sc-s-1) + 20px);
    left: 50%;
    transform: translateX(-50%);
    font-size: var(--sc-fs-sm);
    color: var(--sc-plot-axis);
    white-space: nowrap;
    pointer-events: none;
  }
  .ylab {
    position: absolute;
    left: var(--sc-s-1);
    top: 50%;
    transform: rotate(-90deg) translateX(-50%);
    transform-origin: left top;
    font-size: var(--sc-fs-sm);
    color: var(--sc-plot-axis);
    white-space: nowrap;
    pointer-events: none;
  }
  .legend {
    position: absolute;
    z-index: 2;
    right: calc(var(--sc-s-3) + var(--legend-inset, 0px));
    top: 64px;
    font-size: var(--sc-fs-sm);
  }
  .legend.cat {
    max-height: calc(100% - 108px);
    overflow: auto;
    scrollbar-gutter: stable;
    box-sizing: border-box;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    padding: var(--sc-s-2) var(--sc-s-3);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 130px;
    max-width: 240px;
  }
  .ltitle {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .lrow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: 24px;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    padding: 0 var(--sc-s-1);
    margin: 0 calc(-1 * var(--sc-s-1));
    cursor: pointer;
    font-family: inherit;
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink);
    text-align: left;
  }
  .lrow.off {
    color: var(--sc-muted);
  }
  .sw {
    flex: 0 0 auto;
    width: 12px;
    height: 12px;
    border-radius: var(--sc-r-sm);
  }
  .llabel {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .lcount {
    font-variant-numeric: tabular-nums;
    color: var(--sc-muted);
  }
  .lmore {
    color: var(--sc-muted);
    padding: 0 var(--sc-s-1);
  }
  .legend.num {
    display: grid;
    grid-template-columns: auto auto;
    gap: var(--sc-s-2);
    font-variant-numeric: tabular-nums;
    color: var(--sc-plot-axis);
  }
  .bar {
    width: 10px;
    height: 160px;
    border-radius: var(--sc-r-sm);
  }
  .ends {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    height: 160px;
  }
  .na {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .na .sw {
    margin-left: -1px;
  }
  .uselegend {
    position: absolute;
    z-index: 2;
    right: calc(var(--sc-s-3) + var(--legend-inset, 0px));
    bottom: calc(var(--sc-s-8, 32px) + 20px);
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--sc-fs-sm);
    color: var(--sc-plot-axis);
    pointer-events: none;
  }
  .urow {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .udot {
    flex: 0 0 auto;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--sc-ink);
  }
  .udot.dim {
    opacity: 0.35;
  }
  .udot.unused {
    width: 6px;
    height: 6px;
    margin: 0 1px;
    background: var(--sc-gray-9);
    opacity: 0.7;
  }
  .note {
    position: absolute;
    inset: 0;
    margin: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--sc-s-4);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    text-align: center;
    pointer-events: none;
  }
  .note.danger {
    color: var(--sc-danger-ink);
  }
  .blocked {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
  }
</style>
