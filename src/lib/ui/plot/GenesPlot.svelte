<!-- A Genes plot tab (GenePlot.dc.html, mode "plot"; HANDOFF "Genes plot tab"): the control row (Gene: a chip with ×, or a
     search; Layer; X: categories, then numbers; Split by for a category X; Cells: All | Selection), the caption (gene,
     by / along, X, × Split by, cells, notes, Show on embedding; the Split by key, the mark key, Pin and Save on the right),
     and the chart (genesDraw.ts) with a fixed y-axis column. Every data change (gene, layer, X, Split by, Cells, bins,
     fit) asks Python (genes.by_group / genes.trend) and shows "Computing summaries"; marks redraw at once. States: no
     gene ("Choose a gene"), X to choose, sclab's reasons ("XIST not in the data", "Column 'x' not found", "No cells ·
     selection is empty"), too many sub-groups ("96 groups · 60 at most"). Split by needs sclab with split_by
     (env.info genes_split): until then the select is off, "Needs sclab 0.5.0.dev62". While a step runs Python is busy:
     the tab keeps what it shows and asks once it is free. Pin: a new view (Genes view: gene, layer, X, Split by, display
     options), or on a tab bound to a view "Same as View 3" until it differs, then Update / New view (as the cell plot).
     Touch: a tap shows the tooltip of what is under it (a group's label: its full name) a moment. The chart's accessible
     description lists the groups ("Groups: …", cutLabel.ts GROUP_LABELS_TEXT). Not built: the SVG export, Focus. -->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import { fmtCount } from '../../nb';
  import type { GenesByGroup, GenesMiss, GenesTrend } from '../../backend';
  import { saveBytes, saveText } from '../../download';
  import { plotDrawn } from '../../plot/firstDraw';
  import { readTheme } from '../../plot/colormaps';
  import { fmtAxis, inv } from '../../plot/scale';
  import { droppedNote } from '../../plot/scaleText';
  import HoverReadout, { type ReadoutTip } from './HoverReadout.svelte';
  import { GROUP_LABELS_TEXT, LABEL_TAP_MS } from '../../plot/cutLabel';
  import type { Box } from '../../plot/labelBoxes';
  import { genesModel, genesRequest, genesSvg, genesTheme, splitLegend } from '../../plot/genesFigure';
  import {
    AXIS_W,
    drawAxis,
    drawCat,
    drawNum,
    labeledGeometry,
    hitAt,
    tipOf,
    yScale,
    type CatModel,
    type GenesGeo,
    type GenesTheme,
    type NumModel,
    type YScale,
  } from '../../plot/genesDraw';
  import { dataset } from '../../state/dataset.svelte';
  import { selSig } from '../../state/gpSelection';
  import { geneSearch, type GeneHit } from '../../state/geneSearch.svelte';
  import {
    catColumns,
    defaultLayer,
    fitName,
    genesState,
    layerOptions,
    MIN_FIT,
    nValues,
    numColumns,
    PTS_MAX,
    SCROLL_GROUPS,
    SPLIT_NEEDS,
    splitOff,
    tooManyGroups,
    xKind,
  } from '../../state/genes';
  import { plotData } from '../../state/plotData.svelte';
  import { logByDefault, plots, type GenesTab } from '../../state/plots.svelte';
  import { runtime, toErrorInfo } from '../../state/runtime.svelte';
  import { selection } from '../../state/selection.svelte';
  import { selectRun } from '../../state/selectRun.svelte';
  import { steps } from '../../state/steps.svelte';
  import { toasts } from '../../state/toasts.svelte';
  import { views } from '../../state/views.svelte';
  import { viewLinks } from '../../state/viewLinks.svelte';
  import { VIEW_LINK_TEXT } from '../../state/viewLink';
  import { geneLabels } from '../../state/geneLabels.svelte';
  import { pickedLayer } from '../../state/layerPick';
  import { viewerLayers } from '../../viewer/layers.svelte';
  import LayerBlock from '../viewer/LayerBlock.svelte';
  import Icon from '../Icon.svelte';
  import GeneHitText from '../common/GeneHitText.svelte';
  import { geneHitName } from '../../state/geneLabels';
  import GeneInfoNote from '../geneinfo/GeneInfoNote.svelte';

  let { tab }: { tab: GenesTab } = $props();

  const s = $derived(dataset.summary);
  const kind = $derived(xKind(s, tab.x));
  const isCat = $derived(kind === 'cat');
  const cats = $derived(catColumns(s));
  const nums = $derived(numColumns(s));
  const layers = $derived(layerOptions(s));
  const layer = $derived(tab.layer ?? defaultLayer(s));
  /** the viewer tier: the genes have no layer to be read from (Layers) */
  const layerBlock = $derived(tab.gene ? viewerLayers.block(tab.layer) : null);
  const splitOk = $derived(!!runtime.env?.genes_split);
  const sel = $derived(selection.current);
  const selN = $derived(sel?.count ?? 0);
  const onSel = $derived(tab.cells === 'selection');
  const set = (patch: Parameters<typeof plots.genesSet>[1]) => plots.genesSet(tab.id, patch);

  // ---------------------------------------------------------------- the gene field
  let q = $state('');
  let hits = $state<GeneHit[]>([]);
  let hitIdx = $state(0);
  let qTimer: ReturnType<typeof setTimeout> | undefined;
  let qSeq = 0;
  /** the query the hits are for; Enter before they came is queued and picks the best match on arrival */
  let hitsFor = '';
  let qQueued = false;
  let qWaiting = false;
  function runQuery(v: string) {
    qWaiting = false;
    const n = ++qSeq;
    geneSearch.search(v).then(
      (r) => {
        if (n !== qSeq) return;
        hits = r;
        hitsFor = v;
        hitIdx = 0;
        const go = qQueued && r.length;
        qQueued = false;
        if (go) pickGene(r[0].id);
      },
      () => {
        if (n === qSeq) qQueued = false;
      },
    );
  }
  function typed(v: string) {
    q = v;
    clearTimeout(qTimer);
    qQueued = false;
    hitsFor = '';
    qWaiting = false;
    if (!v.trim()) {
      hits = [];
      qSeq++;
      return;
    }
    qWaiting = true;
    qTimer = setTimeout(() => runQuery(v), 120);
  }
  function pickGene(g: string) {
    q = '';
    hits = [];
    geneSearch.chose(g);
    set({ gene: g });
  }
  function geneKey(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' && hits.length) {
      e.preventDefault();
      hitIdx = (hitIdx + 1) % hits.length;
    } else if (e.key === 'ArrowUp' && hits.length) {
      e.preventDefault();
      hitIdx = (hitIdx - 1 + hits.length) % hits.length;
    } else if (e.key === 'Enter' && q.trim()) {
      e.preventDefault();
      if (hitsFor === q) {
        if (hits[hitIdx]) pickGene(hits[hitIdx].id);
      } else {
        qQueued = true;
        if (qWaiting) {
          clearTimeout(qTimer);
          runQuery(q);
        }
      }
    } else if (e.key === 'Escape') {
      q = '';
      hits = [];
    }
  }

  // ---------------------------------------------------------------- what to show
  const SPLIT_WHY = 'Split by None or another column';
  const MANY_WHY = 'Choose fewer groups or Split by None';
  /** Split by choices: the other categorical columns; more than 8 values off */
  const splitOpts = $derived(cats.filter((c) => c !== tab.x).map((c) => ({ v: c, off: splitOff(nValues(s, c)) })));
  /** Why there is no chart ('' = there is one): no gene, X to choose, the columns, the sub-group limit, the selection */
  const blocked = $derived.by((): { k: 'empty' | 'nox' | 'miss'; title?: string; why?: string } | null => {
    if (!tab.gene) return { k: 'empty' };
    if (!tab.x) return { k: 'nox' };
    if (!kind) return { k: 'miss', title: `Column '${tab.x}' not found` };
    if (tab.split && !s?.obs.some((o) => o.name === tab.split)) return { k: 'miss', title: `Column '${tab.split}' not found` };
    // a Split by over 8 values (a saved tab, or a column that grew): the message, not a chart split anyway
    const vals = tab.split && isCat ? splitOff(nValues(s, tab.split)) : '';
    if (vals) return { k: 'miss', title: vals, why: SPLIT_WHY };
    const many = tab.split ? tooManyGroups(nValues(s, tab.x), nValues(s, tab.split)) : '';
    if (many) return { k: 'miss', title: many, why: MANY_WHY };
    if (onSel && !selN) return { k: 'miss', title: 'No cells · selection is empty' };
    return null;
  });

  /** the request (without the selection's param), as a key: data changes only */
  const req = $derived.by(() => {
    if (blocked || layerBlock) return null;
    return genesRequest({ ...tab, layer: pickedLayer(tab.layer) }, isCat ? 'cat' : 'num', splitOk, logByDefault(tab.x), PTS_MAX);
  });
  const reqKey = $derived(req ? JSON.stringify([req, onSel ? (sel ? selSig(sel) : '') : '']) : '');

  type Res = GenesByGroup | GenesTrend | GenesMiss;
  let res = $state.raw<Res | null>(null);
  let resKey = $state('');
  let loading = $state(false);
  let error = $state('');
  let seq = 0;
  /** the selection's param per selection (a mask is stored once) */
  let selParam: { sig: string; p: Record<string, unknown> } | null = null;

  $effect(() => {
    const id = plotData.dataId();
    const key = reqKey;
    const r = req;
    if (!r || !id) {
      seq++;
      loading = false;
      return;
    }
    const want = `${id}|${key}`;
    if (want === resKey && res) return;
    if (steps.busy) return;
    const n = ++seq;
    loading = true;
    error = '';
    const cur = sel;
    (async () => {
      let cells: Record<string, unknown> = {};
      if (onSel && cur) {
        const sig = selSig(cur);
        if (selParam?.sig !== sig) selParam = { sig, p: await selectRun.paramsOf(cur) };
        cells = { cells: 'selection', selection: selParam.p };
      }
      return runtime.backend.call(r.m, { ...r.p, ...cells } as never) as Promise<Res>;
    })().then(
      (out) => {
        if (n !== seq) return;
        res = out;
        resKey = want;
        loading = false;
      },
      (e) => {
        if (n !== seq) return;
        loading = false;
        const info = toErrorInfo(e);
        if (info.type !== 'Stopped') {
          error = info.message.split('\n')[0] || info.type;
          res = null;
          resKey = '';
        }
      },
    );
  });

  /** the Split by as read is over the limits (a text column: the summary has no count for it): the message instead */
  const over = $derived.by((): { title: string; why: string } | null => {
    const r = !blocked && res && res.state === 'ok' && resKey.endsWith(`|${reqKey}`) && 'groups' in res ? res : null;
    if (!r?.split_by) return null;
    const ns = r.splits?.length ?? null;
    const vals = splitOff(ns);
    if (vals) return { title: vals, why: SPLIT_WHY };
    const many = tooManyGroups(nValues(s, tab.x), ns);
    return many ? { title: many, why: MANY_WHY } : null;
  });
  const ok = $derived(!blocked && !over && res && res.state === 'ok' && resKey.endsWith(`|${reqKey}`) ? res : null);
  const okCat = $derived(ok && 'groups' in ok ? ok : null);
  const okNum = $derived(ok && 'bins' in ok ? ok : null);
  const miss = $derived(!blocked && res && res.state === 'miss' && resKey.endsWith(`|${reqKey}`) ? res : null);
  const missTitle = $derived.by(() => {
    if (!miss) return '';
    if (miss.reason === 'column' || miss.reason === 'not_categorical' || miss.reason === 'not_numeric') return `Column '${miss.groupby ?? miss.x_key ?? tab.x}' not found`;
    if (miss.reason === 'no_cells') return onSel ? 'No cells · selection is empty' : 'No cells';
    return miss.message;
  });
  const missWhy = $derived(
    !miss?.why || (miss.reason === 'gene' && !miss.hvg_only) || miss.reason === 'column' ? '' : miss.why.charAt(0).toUpperCase() + miss.why.slice(1),
  );
  const showLoading = $derived(!blocked && !miss && !over && (loading || (!ok && !error)));
  const chartOn = $derived(!blocked && !!ok && !loading);
  // a message in place of the chart: no chart will draw
  $effect(() => {
    if (blocked || miss || over || error) plotDrawn.fail();
  });

  // ---------------------------------------------------------------- caption
  const nCells = $derived(ok ? ok.n : onSel ? selN : (s?.n_obs ?? 0));
  const notes = $derived.by(() => {
    const out: string[] = [];
    if (okCat && !okCat.split_by && okCat.groups.length > SCROLL_GROUPS) out.push(`${okCat.groups.length} groups · scroll`);
    if (okNum && okNum.n_dropped) out.push(`${fmtCount(okNum.n_dropped, 'cell')} without ${tab.x}`);
    // the expression scale's zeros (cells not expressing: n × (1 − fraction expressing))
    if (tab.o.yscale === 'log') {
      let z = 0;
      if (okCat) for (const g of okCat.groups) z += Math.round(g.n * (1 - g.pct_expressing / 100));
      if (okNum) okNum.bins.n.forEach((n, k) => (z += Math.round(n * (1 - okNum.bins.pct_expressing[k] / 100))));
      const t = droppedNote(z, 'log');
      if (t) out.push(t);
    }
    if (okNum && tab.o.fit !== 'none' && !okNum.fit) out.push(okNum.fit_note || `Fit needs ${MIN_FIT}+ cells`);
    if (okCat && onSel) {
      const nG = new Set(okCat.groups.map((g) => g.cat)).size;
      if (nG < okCat.categories.length) out.push(`${nG} of ${okCat.categories.length} groups in the selection`);
    }
    return out;
  });
  const strip = $derived(tab.o.mark === 'strip');
  const keys = $derived.by(() => {
    if (!ok) return [] as string[];
    if (okCat) return strip ? ['cells', 'median'] : tab.o.box ? ['violin', 'box'] : ['violin'];
    return okNum?.fit ? ['mean', 'fit'] : ['mean'];
  });
  const splitKeys = $derived.by(() => {
    if (!okCat?.split_by) return [];
    const th = theme();
    const m = genesModel(okCat, th, false) as CatModel;
    return m.splitLabels.map((l, j) => ({ label: l, color: m.splitColors[j] }));
  });

  // ---------------------------------------------------------------- the chart
  let area = $state<HTMLDivElement>();
  let scroller = $state<HTMLDivElement>();
  let cv = $state<HTMLCanvasElement>();
  let axCv = $state<HTMLCanvasElement>();
  let hov = $state(-1);
  /** the hovered group's or bin's tooltip (HoverReadout's layout); null: none */
  let tip = $state<ReadoutTip | null>(null);
  let size = $state(0);
  let drawn: { m: CatModel | NumModel; G: GenesGeo; Ys: YScale } | null = null;
  /** the expression ticks' labels as drawn (the y pill hides the ones it covers) */
  let axisLabels = $state.raw<Box[]>([]);
  /** the pointer over the chart (area px); `v`: the expression there for the y readout (null: off the value axis) */
  let pointer = $state<{ x: number; y: number; v: number | null } | null>(null);

  const theme = (): GenesTheme => genesTheme(area ?? document.documentElement);

  const modelOf = (th: GenesTheme): CatModel | NumModel | null => (ok ? genesModel(ok, th, logByDefault(tab.x), tab.o.yscale) : null);
  const drawOpts = $derived({ ...tab.o });

  function sizeCanvas(el: HTMLCanvasElement, w: number, h: number) {
    const dpr = window.devicePixelRatio || 1;
    el.width = Math.round(w * dpr);
    el.height = Math.round(h * dpr);
    el.style.width = `${w}px`;
    el.style.height = `${h}px`;
    const ctx = el.getContext('2d');
    if (!ctx) return null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return ctx;
  }

  $effect(() => {
    void size;
    const o = drawOpts;
    const h = hov;
    if (!chartOn || !cv || !axCv || !scroller) return;
    const th = theme();
    const m = modelOf(th);
    if (!m) return;
    const W = Math.max(120, scroller.clientWidth);
    const H0 = Math.max(200, scroller.clientHeight);
    const mctx = cv.getContext('2d');
    if (!mctx) return;
    // group labels level, or -45° when the slots would cut them short (the embed's rule, labeledGeometry)
    const G0 = labeledGeometry(mctx, th, m, W, H0);
    cv.style.width = `${G0.cw}px`;
    cv.style.height = '1px';
    const H = Math.max(200, scroller.clientHeight || H0);
    const G = labeledGeometry(mctx, th, m, W, H);
    const ctx = sizeCanvas(cv, G.cw, H);
    const actx = sizeCanvas(axCv, AXIS_W, H);
    if (!ctx || !actx) return;
    const Ys = yScale(m, G);
    axisLabels = drawAxis(actx, th, G, Ys, `${geneLabels.short(tab.gene)} · ${ok?.layer_label ?? layer}`, tab.x);
    if (m.kind === 'cat' && G.kind === 'cat') drawCat(ctx, th, m, G, Ys, o, h);
    else if (m.kind === 'num' && G.kind === 'num') drawNum(ctx, th, m, G, Ys, o, tab.x, h);
    drawn = { m, G, Ys };
    plotDrawn.mark();
  });

  $effect(() => {
    const el = scroller;
    if (!el) return;
    const ro = new ResizeObserver(() => size++);
    ro.observe(el);
    return () => ro.disconnect();
  });

  function move(e: PointerEvent) {
    if (!drawn || !cv || !area) return;
    clearTimeout(tapT);
    const r = cv.getBoundingClientRect();
    const i = hitAt(drawn.m, drawn.G, e.clientX - r.left, e.clientY - r.top);
    const t = i >= 0 ? tipOf(drawn.m, i, tab.x, tab.split, strip, fitName(tab.o.fit)) : null;
    const ar = area.getBoundingClientRect();
    const tx = e.clientX - ar.left;
    const ty = e.clientY - ar.top;
    if (i !== hov) hov = i;
    tip = t;
    // the y readout: a dashed line to the expression axis and its value there (original units on a scaled axis)
    const cy = e.clientY - r.top;
    const { G, Ys } = drawn;
    pointer = { x: tx, y: ty, v: cy >= G.y0 && cy <= G.y1 ? inv(Ys.scale, Ys.V(cy)) : null };
  }
  /** touch: a tap's tooltip stays a moment (no hover on touch; the finger's lift leaves the canvas) */
  let tapT: ReturnType<typeof setTimeout> | undefined;
  function leave(e?: PointerEvent) {
    clearTimeout(tapT);
    if (e?.pointerType === 'touch' && tip) {
      tapT = setTimeout(() => leave(), LABEL_TAP_MS);
      return;
    }
    hov = -1;
    tip = null;
    pointer = null;
  }
  $effect(() => () => clearTimeout(tapT));
  /** the accessible description: the groups by their full names */
  const groupsText = $derived(okCat ? GROUP_LABELS_TEXT.groups([...new Set(okCat.groups.map((g) => g.group))]) : '');
  const uid = $props.id();
  // the pointer can rest on the canvas while its chart changes (another tab, a new request, violins to trend): the
  // tooltip described the old marks, so it goes with them
  $effect(() => {
    void [ok, chartOn, kind, tab.id, tab.o.yscale];
    hov = -1;
    tip = null;
    pointer = null;
  });

  const ariaLabel = $derived.by(() => {
    if (okCat) return `${strip ? 'Strip plot of ' : 'Violin plot of '}${geneLabels.short(tab.gene)} (${okCat.layer_label}) by ${tab.x}${okCat.split_by ? ` split by ${okCat.split_by}` : ''}, ${okCat.groups.length} groups, with % expressing per group`;
    if (okNum) return `${geneLabels.short(tab.gene)} (${okNum.layer_label}) along ${tab.x}, ${okNum.bins.n.length} bins${okNum.fit ? ` with a ${fitName(tab.o.fit)} fit` : ''}, with % expressing per bin`;
    return '';
  });

  // ---------------------------------------------------------------- Pin (HANDOFF "Pinned views", a Genes view): a new
  // view; on a tab bound to a view, "Same as View 3" until it differs, then a menu: Update that view or New view
  let pinOpen = $state(false);
  /** the view this tab shows, if it still exists */
  const linked = $derived(tab.view ? views.view(tab.view.id) : undefined);
  const changed = $derived(!!tab.view && genesState(tab) !== tab.view.base);
  const pinOff = $derived(!!views.locked || !chartOn || (!!linked && !changed));
  const pinTip = $derived(views.locked ? views.locked : !chartOn ? 'Nothing to pin' : linked && !changed ? `Same as ${linked.spec.name}` : 'Pin view');
  const figSize = (): [number, number] => [area?.clientWidth ?? 900, area?.clientHeight ?? 520];
  function pinClick() {
    if (pinOff) return;
    saveOpen = false;
    if (linked) {
      pinOpen = !pinOpen;
      return;
    }
    views.pinGenes(tab, figSize());
  }
  function pinChoose(update: boolean) {
    pinOpen = false;
    views.pinGenes(tab, figSize(), update);
  }

  // ---------------------------------------------------------------- Save (PNG at the Views dpi, or SVG)
  let saveOpen = $state(false);
  async function savePng() {
    saveOpen = false;
    if (!drawn || !scroller) return;
    const scale = views.dpi / 100;
    const th = theme();
    const { m, G } = drawn;
    const H = scroller.clientHeight;
    const W = AXIS_W + G.cw;
    const bg = readTheme(area ?? document.documentElement).bg;
    const out = document.createElement('canvas');
    const ctx = out.getContext('2d');
    if (!ctx) return;
    const measure = (font: string, text: string) => {
      ctx.font = font;
      return ctx.measureText(text).width;
    };
    // Split by's legend band above the chart, as in the SVG (none without Split by)
    const leg = splitLegend(th, bg, m, W, H, measure);
    out.width = Math.round(W * scale);
    out.height = Math.round((leg.top + H) * scale);
    ctx.scale(scale, scale);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, leg.top + H);
    leg.paint(ctx);
    ctx.translate(0, leg.top);
    const Ys = yScale(m, G);
    drawAxis(ctx, th, G, Ys, `${geneLabels.short(tab.gene)} · ${ok?.layer_label ?? layer}`, tab.x);
    ctx.translate(AXIS_W, 0);
    if (m.kind === 'cat' && G.kind === 'cat') drawCat(ctx, th, m, G, Ys, tab.o, -1);
    else if (m.kind === 'num' && G.kind === 'num') drawNum(ctx, th, m, G, Ys, tab.o, tab.x, -1);
    const blob = await new Promise<Blob | null>((r) => out.toBlob(r, 'image/png'));
    if (!blob) {
      toasts.push('error', "Can't save the figure · PNG export failed");
      return;
    }
    saveBytes(`${fileName()}.png`, new Uint8Array(await blob.arrayBuffer()), 'image/png');
  }
  const fileName = () => plots.label(tab).replace(/[^\w.\- ]+/g, ' ').trim().replace(/\s+/g, '_') || 'genes';
  /** The same figure as vector shapes and text (no raster), at the size on screen. */
  function saveSvg() {
    saveOpen = false;
    if (!drawn || !scroller) return;
    const th = theme();
    const mc = document.createElement('canvas').getContext('2d');
    const measure = (font: string, text: string) => {
      if (!mc) return text.length * 6.5;
      mc.font = font;
      return mc.measureText(text).width;
    };
    const f = { gene: tab.gene, label: geneLabels.short(tab.gene), layer: tab.layer, x: tab.x, split: tab.split, o: tab.o };
    const svg = genesSvg(th, readTheme(area ?? document.documentElement).bg, drawn.m, drawn.G, f, ok?.layer_label ?? layer, scroller.clientHeight, measure);
    saveText(`${fileName()}.svg`, svg, 'image/svg+xml');
  }
  function docDown(e: PointerEvent) {
    const t = e.target as Element | null;
    if ((saveOpen || pinOpen) && !t?.closest?.('[data-gp-menu]')) saveOpen = pinOpen = false;
  }

  const SKEL = [0.5, 0.15, 0.62, 0.2, 0.08, 0.55, 0.3, 0.1, 0.12, 0.06, 0.07, 0.25];

  onDestroy(() => clearTimeout(qTimer));
</script>

<svelte:document onpointerdown={docDown} />

<div class="gp">
  <GeneInfoNote />
  <div class="ctl" role="toolbar" aria-label="Gene plot">
    <div class="grp" role="group" aria-label="Gene">
      <span class="lbl">Gene</span>
      <span class="genebox">
        {#if tab.gene}
          <span class="chip">
            <span class="chiptext" class:mono={geneLabels.keepMono(tab.gene)} title={geneLabels.tip(tab.gene)}>{geneLabels.short(tab.gene)}</span>
            <button type="button" data-sc="btn-icon" class="chipx" aria-label="Clear gene {geneLabels.short(tab.gene)}" title="Clear" onclick={() => set({ gene: '' })}><Icon name="x" size={14} /></button>
          </span>
        {:else}
          <Icon name="search" size={14} style="flex:0 0 auto;margin-left:var(--sc-s-2);color:var(--sc-muted)" />
          <input
            name="genes-search"
            type="search"
            class="geneq"
            value={q}
            oninput={(e) => typed(e.currentTarget.value)}
            onkeydown={geneKey}
            placeholder="Search genes"
            aria-label="Search genes"
            autocomplete="off"
            spellcheck="false"
          />
          {#if q.trim()}
            <div class="sugg" role="listbox" aria-label="Genes">
              {#each hits as h, i (h.id)}
                <button type="button" data-sc="row" role="option" aria-selected={i === hitIdx} aria-label={geneHitName(h) ?? undefined} class="sugrow" class:on={i === hitIdx} onpointerdown={(e) => e.preventDefault()} onclick={() => pickGene(h.id)}><GeneHitText hit={h} /></button>
              {:else}
                <span class="none">No match</span>
              {/each}
            </div>
          {/if}
        {/if}
      </span>
    </div>
    <label class="grp"
      ><span class="lbl">Layer</span>
      <select name="genes-layer" class="field sel" data-sc="field" value={layer} onchange={(e) => set({ layer: e.currentTarget.value })}>
        {#each layers as o (o.v)}<option value={o.v}>{o.label}</option>{/each}
      </select>
    </label>
    <label class="grp"
      ><span class="lbl">X</span>
      <select name="genes-x" class="field sel mono" data-sc="field" value={tab.x} onchange={(e) => set({ x: e.currentTarget.value })}>
        <option value="" disabled>Choose…</option>
        {#if tab.x && !kind}<option value={tab.x}>{tab.x}</option>{/if}
        <optgroup label="Categories">{#each cats as c (c)}<option value={c}>{c}</option>{/each}</optgroup>
        <optgroup label="Numbers">{#each nums as c (c)}<option value={c}>{c}</option>{/each}</optgroup>
      </select>
    </label>
    {#if isCat}
      <label class="grp" title={splitOk ? undefined : SPLIT_NEEDS}
        ><span class="lbl">Split by</span>
        <select name="genes-split" class="field sel mono" data-sc="field" value={tab.split} disabled={!splitOk} onchange={(e) => set({ split: e.currentTarget.value })}>
          <option value="">None</option>
          {#each splitOpts as o (o.v)}<option value={o.v} disabled={!!o.off} title={o.off || undefined}>{o.v}</option>{/each}
        </select>
      </label>
    {/if}
    <div class="grp" role="group" aria-label="Cells">
      <span class="lbl">Cells</span>
      <div class="seg" role="radiogroup" aria-label="Cells">
        <button type="button" role="radio" data-sc="seg" aria-checked={!onSel} class:on={!onSel} onclick={() => onSel && set({ cells: 'all' })}>All</button>
        <button
          type="button"
          role="radio"
          data-sc="seg"
          aria-checked={onSel}
          aria-disabled={!selN}
          class="sc-num"
          class:on={onSel}
          class:off={!selN}
          title={selN ? undefined : 'No selection'}
          onclick={() => selN && !onSel && set({ cells: 'selection' })}>{selN ? `Selection · ${selN.toLocaleString('en-US')}` : 'Selection'}</button
        >
      </div>
    </div>
  </div>

  <div class="cap">
    {#if tab.gene && tab.x}
      <strong class="capgene" class:mono={geneLabels.keepMono(tab.gene)} title={geneLabels.tip(tab.gene)}>{geneLabels.short(tab.gene)}</strong>
      <span>{kind === 'num' ? 'along' : 'by'}</span>
      <strong class="capx mono">{tab.x}</strong>
      {#if okCat?.split_by}<span>×</span><strong class="capx mono">{okCat.split_by}</strong>{/if}
      <span><span class="num sc-num">{nCells.toLocaleString('en-US')}</span>&nbsp;{onSel ? 'cells · selection' : 'cells'}</span>
      {#each notes as n (n)}<span class="note"><Icon name="info" size={14} />{n}</span>{/each}
      <button type="button" data-sc="link" class="emb" title="Color the cell plot by {geneLabels.short(tab.gene)}" onclick={() => plots.genesShowEmb(tab.gene, tab.layer)}>
        <Icon name="chart-scatter" size={14} />Show on embedding
      </button>
    {/if}
    <span class="capright">
      {#if okCat?.split_by}
        <span class="key" role="note" aria-label="Split by {okCat.split_by}">
          <span class="mono keyname">{okCat.split_by}</span>
          {#each splitKeys as k (k.label)}<span class="keyitem"><span class="sw" style="background:{k.color}" aria-hidden="true"></span>{k.label}</span>{/each}
        </span>
      {/if}
      {#if tab.gene && tab.x}
        <span class="key" role="note" aria-label="Key">
          {#each keys as k (k)}
            <span class="keyitem">
              <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                {#if k === 'violin'}<path d="M8 2C11 5 12 8 8 14C4 8 5 5 8 2Z" style="fill:var(--sc-ink-2);opacity:.35" />
                {:else if k === 'box'}<path d="M6.5 5h3v6h-3z" style="fill:var(--sc-ink)" /><path d="M8 1v4M8 11v4" fill="none" style="stroke:var(--sc-ink);stroke-width:1;opacity:.6" />
                {:else if k === 'cells'}<path d="M4 5a1.5 1.5 0 1 1 0 3a1.5 1.5 0 1 1 0-3zM9 9a1.5 1.5 0 1 1 0 3a1.5 1.5 0 1 1 0-3zM12 4a1.5 1.5 0 1 1 0 3a1.5 1.5 0 1 1 0-3z" style="fill:var(--sc-ink-2);opacity:.6" />
                {:else if k === 'median'}<path d="M3 8h10" fill="none" style="stroke:var(--sc-ink);stroke-width:2;stroke-linecap:round" />
                {:else if k === 'mean'}<path d="M8 5a3 3 0 1 1 0 6a3 3 0 1 1 0-6z" style="fill:var(--sc-ink)" /><path d="M8 1v14" fill="none" style="stroke:var(--sc-ink);stroke-width:2;opacity:.75" />
                {:else}{#if tab.o.band}<path d="M1 6h14v4H1z" style="fill:var(--sc-cat-1);opacity:.16" />{/if}<path d="M1 8h14" fill="none" style="stroke:var(--sc-cat-1);stroke-width:2" />{/if}
              </svg>
              {k === 'violin' ? 'Violin · expressing cells' : k === 'box' ? 'Box · all cells' : k === 'cells' ? 'Cells' : k === 'median' ? 'Median' : k === 'mean' ? 'Bin mean · IQR' : tab.o.band ? `${fitName(tab.o.fit)} · 95% band` : fitName(tab.o.fit)}
            </span>
          {/each}
        </span>
      {/if}
      <span class="tools" role="toolbar" aria-label="Plot tools">
        <span class="menuwrap" data-gp-menu>
          <button
            type="button"
            data-sc="btn-icon"
            class="tool text"
            aria-label="Pin view"
            aria-haspopup={linked ? 'menu' : undefined}
            aria-expanded={linked ? pinOpen : undefined}
            aria-disabled={pinOff}
            title={pinTip}
            onclick={pinClick}><Icon name="pin" size={16} />Pin</button
          >
          {#if pinOpen && linked && !pinOff}
            <div class="menu" role="menu" aria-label="Pin view">
              <button type="button" data-sc="row" role="menuitem" class="item" onclick={() => pinChoose(true)}>Update {linked.spec.name}</button>
              <button type="button" data-sc="row" role="menuitem" class="item" onclick={() => pinChoose(false)}>New view</button>
            </div>
          {/if}
        </span>
        <!-- Copy link: this tab's settings (and a selection rule) as a link to the app (viewLinks) -->
        <button
          type="button"
          data-sc="btn-icon"
          class="tool"
          data-copy-link="genes"
          aria-label={VIEW_LINK_TEXT.copy}
          aria-disabled={viewLinks.off ? true : undefined}
          title={viewLinks.off || VIEW_LINK_TEXT.copy}
          onclick={() => {
            pinOpen = false;
            saveOpen = false;
            if (viewLinks.off) return;
            void viewLinks.copy({ kind: 'genes', tab });
          }}><Icon name="link" size={16} /></button
        >
        <span class="menuwrap" data-gp-menu>
          <button
            type="button"
            data-sc="btn-icon"
            class="tool"
            aria-label="Save figure"
            aria-haspopup="menu"
            aria-expanded={saveOpen}
            aria-disabled={!chartOn}
            title="Save figure"
            onclick={() => {
              pinOpen = false;
              if (chartOn) saveOpen = !saveOpen;
            }}><Icon name="download" size={16} /></button
          >
          {#if saveOpen}
            <div class="menu" role="menu" aria-label="Save figure">
              <button type="button" data-sc="row" role="menuitem" class="item" onclick={savePng}>PNG · {views.dpi}&nbsp;dpi</button>
              <button type="button" data-sc="row" role="menuitem" class="item" onclick={saveSvg}>SVG</button>
            </div>
          {/if}
        </span>
      </span>
    </span>
  </div>

  <div class="area" bind:this={area}>
    {#if chartOn}
      <div class="axcol"><canvas bind:this={axCv} aria-hidden="true"></canvas></div>
      <div class="scroll" bind:this={scroller} role="img" aria-label={ariaLabel} aria-describedby={groupsText ? `${uid}-groups` : undefined}>
        <canvas bind:this={cv} onpointermove={move} onpointerdown={(e) => e.pointerType === 'touch' && move(e)} onpointerleave={leave}></canvas>
      </div>
      {#if groupsText}<span id="{uid}-groups" class="visually-hidden" data-groups-desc>{groupsText}</span>{/if}
      {#if pointer}
        <!-- the y readout (a dashed line to the expression axis, its value there) and the group's or bin's tooltip -->
        <HoverReadout
          w={area?.clientWidth ?? 0}
          h={area?.clientHeight ?? 0}
          {pointer}
          lines={pointer.v != null ? [{ x1: pointer.x, y1: pointer.y, x2: AXIS_W, y2: pointer.y }] : []}
          pills={pointer.v != null ? [{ axis: 'y', at: pointer.y, pos: AXIS_W, text: fmtAxis(pointer.v), labels: axisLabels }] : []}
          {tip}
        />
      {/if}
    {:else if layerBlock}
      <LayerBlock block={layerBlock} />
    {:else if blocked?.k === 'empty'}
      <div class="center">
        <Icon name="search" size={24} style="color:var(--sc-muted)" />
        <strong>Choose a gene</strong>
        <span class="sub">Or click a gene in a result table</span>
      </div>
    {:else if blocked?.k === 'nox'}
      <div class="center">
        <strong>Choose X</strong>
        <span class="sub">A category gives violins; a number gives a trend</span>
      </div>
    {:else if blocked?.k === 'miss' || miss || over}
      {@const why = blocked?.why || over?.why || missWhy}
      <div class="center" role="status">
        <Icon name="info" size={20} style="color:var(--sc-muted)" />
        <strong>{blocked?.title ?? over?.title ?? missTitle}</strong>
        {#if why}<span class="sub">{why}</span>{/if}
      </div>
    {:else if error}
      <div class="center" role="status">
        <Icon name="circle-alert" size={20} style="color:var(--sc-danger)" />
        <strong>Can't compute the summaries</strong>
        <span class="sub">{error}</span>
      </div>
    {:else if showLoading}
      <div class="load" role="status" aria-live="polite">
        <span class="sweep" aria-hidden="true"><span></span></span>
        <span class="loadlbl">Computing summaries</span>
        <div class="skel" aria-hidden="true">{#each SKEL as h, i (i)}<span style="height:{Math.round(20 + h * 70)}%"></span>{/each}</div>
      </div>
    {/if}
  </div>
</div>

<style>
  .gp {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .ctl {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sc-s-2) var(--sc-s-4);
    padding: var(--sc-s-2) var(--sc-s-2) 0 var(--sc-s-4);
  }
  .grp {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex: 0 0 auto;
  }
  .lbl {
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .sel {
    width: auto;
    min-width: 88px;
    max-width: 220px;
  }
  .sel.mono {
    min-width: 120px;
    font-size: var(--sc-fs-sm);
  }
  .mono {
    font-family: var(--sc-font-mono);
  }
  .genebox {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    box-sizing: border-box;
    width: 168px;
    height: var(--sc-h-md);
    padding: 0 2px;
    border: 1px solid var(--sc-field);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
  }
  .chip {
    position: relative;
    display: inline-flex;
    align-items: center;
    box-sizing: border-box;
    height: var(--sc-h-sm);
    margin-left: 1px;
    padding: 0 26px 0 var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface-2);
  }
  .chiptext {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    white-space: nowrap;
  }
  .chipx {
    position: absolute;
    right: 3px;
    top: 50%;
    margin-top: -10px;
    width: 20px;
    height: 20px;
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
  .geneq {
    flex: 1 1 auto;
    min-width: 0;
    height: 28px;
    border: 0;
    padding: 0 var(--sc-s-1);
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    color: var(--sc-ink);
  }
  .sugg {
    position: absolute;
    z-index: 20;
    top: calc(100% + 4px);
    left: -1px;
    width: 280px;
    max-height: 320px;
    overflow: auto;
    scrollbar-gutter: stable;
    box-sizing: border-box;
    padding: var(--sc-s-1);
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
  }
  .sugrow {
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
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink);
  }
  .sugrow.on {
    background: var(--sc-surface-sunk);
  }
  .none {
    padding: var(--sc-s-1) var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .seg {
    display: inline-flex;
    flex: 0 0 auto;
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    box-sizing: border-box;
    height: var(--sc-h-md);
    border: 0;
    padding: 0 var(--sc-s-3);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    background: var(--sc-surface);
    color: var(--sc-ink-2);
    font-weight: var(--sc-fw-medium);
  }
  .seg button + button {
    border-left: 1px solid var(--sc-line-strong);
  }
  .seg button.on {
    background: var(--sc-ink);
    color: var(--sc-on-accent);
    font-weight: var(--sc-fw-semibold);
  }
  .seg button.off {
    background: var(--sc-surface-2);
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .cap {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sc-s-1) var(--sc-s-2);
    min-height: 32px;
    padding: var(--sc-s-1) var(--sc-s-2) 0 var(--sc-s-4);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .capgene {
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    letter-spacing: var(--sc-tracking-tight);
    color: var(--sc-ink);
  }
  .capx {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
  }
  .num {
    color: var(--sc-ink);
  }
  .note {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .emb {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    height: 24px;
    padding: 0 var(--sc-s-1);
    border: 0;
    background: transparent;
    cursor: pointer;
    font-family: inherit;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-link);
  }
  .capright {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-3);
    margin-left: auto;
    flex: 0 0 auto;
  }
  .key {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-3);
    color: var(--sc-ink-2);
  }
  .keyname {
    color: var(--sc-ink);
  }
  .keyitem {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .sw {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 2px;
  }
  .tools {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .menuwrap {
    position: relative;
    display: flex;
  }
  .tool {
    box-sizing: border-box;
    width: var(--sc-h-md);
    height: var(--sc-h-md);
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-md);
    display: flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    color: var(--sc-ink-2);
    cursor: pointer;
  }
  .tool.text {
    width: auto;
    gap: var(--sc-s-1);
    padding: 0 var(--sc-s-2);
    font-family: inherit;
    font-size: var(--sc-fs-md);
  }
  .tool[aria-disabled='true'] {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .tool.text[aria-disabled='true'] {
    background: var(--sc-surface-2);
  }
  .tool[aria-expanded='true'] {
    background: var(--sc-surface-sunk);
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
    color: var(--sc-ink);
    white-space: nowrap;
  }
  .area {
    position: relative;
    flex: 1 1 0;
    min-height: 0;
    display: flex;
    margin: var(--sc-s-2) var(--sc-s-2) var(--sc-s-2) 0;
  }
  .axcol {
    flex: 0 0 88px;
    width: 88px;
  }
  .axcol canvas,
  .scroll canvas {
    display: block;
  }
  .scroll {
    flex: 1 1 0;
    min-width: 0;
    overflow-x: auto;
    overflow-y: hidden;
  }
  .center {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-6);
    text-align: center;
  }
  .center strong {
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
  }
  .sub {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .load {
    position: relative;
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-3) var(--sc-s-4) var(--sc-s-8) 88px;
    gap: var(--sc-s-3);
  }
  .sweep {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    height: 2px;
    overflow: hidden;
    background: var(--sc-gray-4);
  }
  .sweep span {
    display: block;
    width: 30%;
    height: 100%;
    background: var(--sc-run);
    animation: gp-sweep var(--sc-dur-sweep, 1.4s) linear infinite;
  }
  @keyframes gp-sweep {
    from {
      margin-left: -30%;
    }
    to {
      margin-left: 100%;
    }
  }
  .loadlbl {
    align-self: flex-end;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    line-height: 16px;
  }
  .skel {
    flex: 1 1 auto;
    display: flex;
    align-items: flex-end;
    justify-content: space-around;
    gap: var(--sc-s-3);
    border-bottom: 1px solid var(--sc-plot-frame);
  }
  .skel span {
    flex: 1 1 0;
    max-width: 48px;
    border-radius: var(--sc-r-md);
    background: var(--sc-surface-sunk);
  }
</style>
