<!-- Plot area (LayoutB.dc.html frame): a row above, left to right: the selection chip (SelectionChip), the plot state
     text (Data / Dimensions / Color / Size; 1D: Variable / Group by; flex, ellipsis, the full text in its tooltip), the
     gene shortcuts (GeneShortcuts, while a gene colors a cell plot or a Genes tab has one; 8 px before the search, no
     divider) and the gene search (GeneSearch, 200 px, at the far right). When space is short (plotRowFit): the state text
     shrinks to 120 px, the shortcuts fold into "+N" (last first), the "CD3E by" lead-in hides, the search shrinks to
     140 px, the selection chip shows only its count. The plot tab strip (HANDOFF "Plot tabs") with + (New plot tab → Gene plot) over the current tab. The main tab and
     the colored tabs draw the cell plot (CellPlot) with their own controls; a volcano or dot plot tab draws the figure
     (the dot plot with its own Group by, Genes, Swap axes and Scale per gene, and the legend). Only the tab in view is
     mounted, so hidden tabs fetch nothing. Not built: the overflow menu of the tab strip (tabs scroll instead).
     The state text's Color part is a button ("Color column · C"): it and the "C" key open the Color column picker
     (ColorPicker, specs/control-shortcuts.md) under it, or at the start of the state text when the part is cut off. No
     Color (1D, a Genes tab, a figure): no button, the key does nothing. -->
<script lang="ts">
  import { needsPython, python } from '../../viewer/python.svelte';
  import { analyze } from '../../viewer/analyze.svelte';
  import { viewerMode } from '../../viewer/mode';
  import { VIEWER_TEXT } from '../../viewer/text';
  import { selection } from '../../state/selection.svelte';
  import { selectRun } from '../../state/selectRun.svelte';
  import { ui } from '../../state/ui.svelte';
  import { isColorKey, isInvertKey, colorKeyOk, overlayOpen, plotKeyBlocked } from '../../util/keys';
  import { keyHint } from '../../util/shortcuts';
  import { keyPrefs } from '../../state/shortcuts.svelte';
  import { colorPick, plotColorable } from '../../state/colorPick.svelte';
  import { COLOR_PICK_TEXT, colorCut, pickAnchor } from '../../plot/colorPick';
  import { plotDrawn } from '../../plot/firstDraw';
  import ColorPicker from '../plot/ColorPicker.svelte';
  import { tick } from 'svelte';
  import { fmtInt } from '../../state/clock.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { dotLayerText } from '../../plot/dotFigure';
  import { basisName, componentName, dimsOf, distOf, exprControls, MAIN, plots, type DotGenesMode, type DotTab } from '../../state/plots.svelte';
  import { defaultLayer, GS_W, plotRowFit, scBodyW, scShort, SC_LEAD_GAP } from '../../state/genes';
  import { geneShortcuts } from '../../state/geneShortcuts.svelte';
  import GeneSearch from '../plot/GeneSearch.svelte';
  import GeneShortcuts from '../plot/GeneShortcuts.svelte';
  import { groupLabel } from '../../state/resultKinds';
  import { results } from '../../state/results.svelte';
  import { views } from '../../state/views.svelte';
  import Icon from '../Icon.svelte';
  import CellPlot from '../plot/CellPlot.svelte';
  import SelectionChip from '../plot/SelectionChip.svelte';
  import FitPreviewFigure from '../plot/FitPreviewFigure.svelte';
  import GenesPlot from '../plot/GenesPlot.svelte';
  import VarianceFigure from '../plot/VarianceFigure.svelte';
  import ShortTitle from '../results/ShortTitle.svelte';
  import PcaView from '../results/PcaView.svelte';
  import StartFigure from '../plot/StartFigure.svelte';
  import { pseudotime } from '../../state/pseudotime.svelte';
  import Volcano from '../results/Volcano.svelte';
  import DotPlot from '../results/DotPlot.svelte';
  import DotRowsMenu from '../results/DotRowsMenu.svelte';
  import { geneLabels } from '../../state/geneLabels.svelte';
  import { pickGroup } from '../results/actions';
  import EnrichmentView from '../results/EnrichmentView.svelte';
  import ProfileFigure from '../results/ProfileFigure.svelte';
  import PeakTimes from '../results/PeakTimes.svelte';

  /** `compact`: the viewer's embed (one plot tab, no tab strip) */
  let { compact = false }: { compact?: boolean } = $props();

  const act = $derived(plots.active);
  const tabBrush = $derived(act?.kind === 'volcano' ? results.brushOf(act.key, act.group, act.identity) : null);
  const tabPadj = $derived(act?.kind === 'volcano' ? (results.view(act.key)?.padj ?? null) : null);
  let brushCount = $state(0);
  let figBody = $state<HTMLDivElement>();
  let volcano = $state<ReturnType<typeof Volcano>>();
  let dot = $state<ReturnType<typeof DotPlot>>();

  /** Pin on a result figure: a snapshot of what it draws (PNG only, not restorable, not saved in the file). The picture
   *  is the canvas now; the PNG is drawn again at the Views dpi by the figure's own drawing. A dot plot is drawn whole
   *  (not only the scrolled part) with its legend. */
  function pinFigure(name: string) {
    const d = act?.kind === 'dot' ? dot?.snapshot() : null;
    if (d) {
      const dpr = window.devicePixelRatio || 1;
      const cv = document.createElement('canvas');
      cv.width = Math.round(d.w * dpr);
      cv.height = Math.round(d.h * dpr);
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      d.render(ctx, dpr);
      views.snapshot(name, cv, d.w, d.h, d.render);
      return;
    }
    const cv = figBody?.querySelector('canvas');
    if (!cv || !cv.width) return;
    views.snapshot(name, cv, cv.clientWidth, cv.clientHeight, volcano?.snapshot() ?? null);
  }

  // ---- dot plot tab
  const GENE_MODES: [DotGenesMode, string][] = [
    ['top3', 'Top 3 per group'],
    ['top5', 'Top 5 per group'],
    ['top10', 'Top 10 per group'],
    ['custom', 'Custom'],
  ];
  /** obs columns a dot plot can group by (not numbers) */
  const groupCols = $derived((dataset.summary?.obs ?? []).filter((o) => o.kind !== 'numeric').map((o) => o.name));
  const dotInfo = $derived(act?.kind === 'dot' ? results.list.find((r) => r.key === act.key) : undefined);
  /** the tab's genes as a request */
  const dotPadj = $derived(act?.kind === 'dot' ? (results.view(act.key)?.padj ?? null) : null);
  const dotGenes = $derived(act?.kind === 'dot' ? (act.genes === 'custom' ? { custom: act.custom } : { top: Number(act.genes.slice(3)), padj: dotPadj }) : { top: 3, padj: null });
  let geneText = $state('');
  /** custom genes the data doesn't have (the last add) */
  let notFound = $state<string[]>([]);
  /** the top gene of each contrast: Custom starts from them (6 at most); the others are offered as "+ gene" */
  let topOne = $state<string[]>([]);

  $effect(() => {
    const t = act;
    if (t?.kind !== 'dot' || t.genes !== 'custom') return;
    void results.gen;
    let live = true;
    results.dotplot(t.key, t.identity, null, { top: 1, padj: results.view(t.key)?.padj ?? null }).then(
      (d) => {
        if (!live) return;
        topOne = [...new Set(d.genes)];
        if (!t.custom.length) t.custom = topOne.slice(0, 6);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  });

  function setGenes(t: DotTab, mode: DotGenesMode) {
    t.genes = mode;
    notFound = [];
  }

  function addGene(t: DotTab, text: string) {
    const g = geneLabels.resolve(text);
    geneText = '';
    if (!g) return;
    notFound = [];
    if (!t.custom.some((x) => x.toLowerCase() === g.toLowerCase())) t.custom = [...t.custom, g];
  }

  /** The list as the data names it ("cd3e" -> "CD3E"); names it lacks leave the list, named in "Not found". */
  function resolved(t: DotTab, genes: string[], missing: string[]) {
    if (missing.length) notFound = missing;
    if (genes.join('\n') !== t.custom.join('\n')) t.custom = genes;
  }

  // ---- the row above the plot: selection, gene search, plot state, shortcuts
  const gsGene = $derived(plots.geneNow);
  const shortOn = $derived(!!gsGene && (!act || act.kind === 'color' || act.kind === 'genes') && !pseudotime.drawing);
  const stateC = $derived(plots.shownControls);
  /** the plot state text's parts: [label, value, mono] */
  const stateParts = $derived.by((): [string, string, boolean][] => {
    const c = stateC;
    const s = dataset.summary;
    if (!c || !s) return [];
    const dims = dimsOf(c, s);
    const parts: [string, string, boolean][] = [
      ['Data', basisName(c.data_key), false],
      ['Dimensions', dims, false],
    ];
    if (dims === '1D') {
      const d = distOf(c, s);
      const [t, ...rest] = d.v.split(':');
      const name = rest.join(':');
      parts.push(['Variable', t === 'comp' ? componentName(c.data_key, Math.max(0, Number(name.replace(/\D+/g, '')) - 1)) : t === 'gene' ? geneLabels.short(name) : name, true]);
      parts.push(['Group by', d.group ?? 'none', true]);
      return parts;
    }
    const g = c.gene;
    const layer = g ? (g.layer ?? defaultLayer(s)) : '';
    parts.push(['Color', g ? `${geneLabels.short(g.gene)} · ${layer === 'X' ? s.x_name || 'X' : layer}` : (c.color ?? 'none'), true]);
    parts.push(['Size', 'none', true]);
    return parts;
  });
  let selRow = $state<HTMLDivElement>();
  let rowW = $state(0);
  /** the selection chip's width with its summary (SelectionChip measures it) */
  let chipFullW = $state(0);
  /** and with the count only */
  let chipCountW = $state(0);
  let measure: CanvasRenderingContext2D | null = null;
  function textW(t: string, mono: boolean): number {
    if (typeof document === 'undefined') return t.length * 7;
    measure ??= document.createElement('canvas').getContext('2d');
    if (!measure) return t.length * 7;
    const cs = getComputedStyle(selRow ?? document.body);
    measure.font = `500 12px ${mono ? cs.getPropertyValue('--sc-font-mono') || 'monospace' : cs.fontFamily || 'sans-serif'}`;
    return measure.measureText(t).width;
  }
  /** the state text, whole (its tooltip: it ellipsizes) */
  const stateText = $derived(stateParts.map(([l, v]) => `${l} ${v}`).join(' · '));
  /** how the row folds at this width (genes.ts plotRowFit): shortcuts shown, the lead-in, the search's width, the chip */
  const fit = $derived.by(() => {
    if (!rowW) return { n: Infinity, lead: true, gsW: GS_W, chipCount: false };
    const chipCap = (shortOn ? 0.28 : 0.6) * rowW;
    return plotRowFit({
      rowW,
      chipFull: Math.min(chipFullW || 0, chipCap),
      chipCount: Math.min(chipCountW || 0, chipFullW || 0),
      widths: shortOn ? geneShortcuts.shown.map((sc) => scBodyW(textW(scShort(sc), false))) : [],
      leadW: Math.ceil(textW(geneLabels.short(gsGene), geneLabels.keepMono(gsGene)) + textW(' by', false)) + SC_LEAD_GAP,
      group: shortOn,
    });
  });
  $effect(() => {
    const el = selRow;
    if (!el) return;
    const ro = new ResizeObserver(() => (rowW = el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  });

  // ---- the strip's + (New plot tab → Gene plot)
  let addOpen = $state(false);
  let addBtn = $state<HTMLButtonElement>();
  let addPlace = $state('');
  /** the menu's width: the viewer tier's analyses with their tag need more */
  const ADD_W = viewerMode.byAddress ? 240 : 200;
  /** Fixed position from the + button, kept 8 px inside the viewport (the strip scrolls sideways and the frame is
   *  overflow hidden, so a menu placed in the flow got cut off): right edge on the button's, below it, or above when
   *  there's no room below. */
  function measureAdd() {
    if (!addBtn) return;
    const r = addBtn.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.right - ADD_W, window.innerWidth - ADD_W - 8));
    const down = window.innerHeight - r.bottom - 12 >= 60 || r.top < 60;
    addPlace = `left:${left}px;` + (down ? `top:${r.bottom + 4}px;` : `bottom:${window.innerHeight - r.top + 4}px;`);
  }
  async function toggleAdd() {
    addOpen = !addOpen;
    if (!addOpen) return;
    python.hint(); // the viewer tier: opening the + menu starts Python (SPEC §3.10); elsewhere nothing
    measureAdd();
    await tick();
    document.querySelector<HTMLButtonElement>('[data-ptab-menu] [role="menuitem"]')?.focus();
  }
  function closeAdd(refocus: boolean) {
    addOpen = false;
    if (refocus) addBtn?.focus();
  }
  /** The open menu goes to the end of <body>: no overflow or stacking context of the plot frame can clip or cover it. */
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }
  function addGenePlot() {
    closeAdd(false);
    plots.addGenePlot();
  }
  /** the viewer tier's + menu: a temporary analysis (SPEC §3.3), Analyze opens with its form */
  function addAnalysis(form: 'de' | 'score') {
    closeAdd(false);
    analyze.openFor(form);
  }
  const tier = viewerMode.byAddress;
  const selCount = $derived(selection.current?.count ?? 0);
  function docDown(e: PointerEvent) {
    if (addOpen && !(e.target as Element | null)?.closest?.('[data-ptab-add],[data-ptab-menu]')) closeAdd(false);
  }
  function winKey(e: KeyboardEvent) {
    if (addOpen && e.key === 'Escape') {
      e.stopPropagation();
      closeAdd(true);
    }
  }
  /** what stops a plot key ("I", "C"): Single-key shortcuts off, a menu, listbox or dialog, the catalog, a drag, a path */
  const guards = () => ({ single: keyPrefs.single, overlay: overlayOpen(), catOpen: ui.catOpen, dragging: selection.dragging, drawing: !!pseudotime.drawing });
  // "I" inverts the selection, from the plot or the Select tab; not while a shape or a path is drawn, nor with a menu or
  // dialog open (bubbling: a handler that took the key comes first)
  function invertKey(e: KeyboardEvent) {
    if (!isInvertKey(e) || selectRun.invertReason() || plotKeyBlocked(guards())) return;
    e.preventDefault();
    selectRun.invert();
  }

  // ---- the Color button and the "C" key: the Color column picker
  let colorBtn = $state<HTMLButtonElement>();
  let pstateEl = $state<HTMLParagraphElement>();
  let pickPlace = $state('');
  /** the viewer tier: the key and the button wait for the first plot */
  let drawnOnce = $state(false);
  $effect(() => {
    if (!tier) return;
    return plotDrawn.on(() => (drawnOnce = true));
  });
  const colorLocked = $derived(!!pseudotime.drawing);
  /** the plot in view has a Color (2D, 3D cell plot) and, in the viewer tier, has drawn */
  const colorOn = $derived(plotColorable(stateC, dataset.summary) && (!tier || drawnOnce));
  /** 4 px under the Color part, left-aligned with it (under the state text, at its start, when the part is cut off by
   *  the ellipsis), kept in the row (plot/colorPick.ts pickAnchor) */
  function placePick() {
    const row = selRow?.getBoundingClientRect();
    if (!row) return;
    if (pstateEl) pstateEl.scrollLeft = 0;
    const a = pickAnchor(row, colorBtn?.getBoundingClientRect(), pstateEl?.getBoundingClientRect());
    pickPlace = `left:${a.left}px;top:${a.top}px;`;
  }
  /** Tab onto a Color part the ellipsis hides: the state text keeps its start in view and shows the focus ring itself */
  let colorFocusCut = $state(false);
  function colorFocus() {
    if (pstateEl) pstateEl.scrollLeft = 0;
    colorFocusCut = colorCut(colorBtn?.getBoundingClientRect(), pstateEl?.getBoundingClientRect());
  }
  function openPick(from: { focus?: () => void } | null) {
    placePick();
    colorPick.show(from);
  }
  function clickColor() {
    if (colorLocked) return;
    if (colorPick.open) colorPick.close(true);
    else openPick(colorBtn ?? null);
  }
  function colorBtnKey(e: KeyboardEvent) {
    if (e.key !== 'ArrowDown' || colorLocked || colorPick.open) return;
    e.preventDefault();
    openPick(colorBtn ?? null);
  }
  // "C" opens the picker (the same guards as "I"; not in the embed, where the host page owns the keyboard)
  function colorKey(e: KeyboardEvent) {
    if (!isColorKey(e) || !colorKeyOk(e, { ...guards(), colorable: colorOn, embed: compact })) return;
    e.preventDefault();
    openPick(document.activeElement as HTMLElement | null);
  }
  // the plot changed under the picker (another tab, 1D, a path): it closes
  $effect(() => {
    if (colorPick.open && (!colorOn || colorLocked)) colorPick.close(false);
  });
  // a fixed menu would detach from its button when the strip or something behind it scrolls: close instead
  $effect(() => {
    if (!addOpen) return;
    const onScroll = (e: Event) => {
      const t = e.target as Element | null;
      if (!(t instanceof Element && t.closest('[data-ptab-menu]'))) closeAdd(false);
    };
    document.addEventListener('scroll', onScroll, true);
    return () => document.removeEventListener('scroll', onScroll, true);
  });

  const all = $derived([
    { id: MAIN, label: plots.mainLabel, tip: plots.mainLabel, main: true },
    ...plots.tabs.map((t) => ({ id: t.id, label: plots.label(t), tip: plots.tip(t), main: false, table: t.kind === 'enrichment' || t.kind === 'pca', short: t.kind === 'enrichment' ? t.short : null })),
  ]);

  function onKey(e: KeyboardEvent, i: number) {
    const k = e.key;
    if (k !== 'ArrowLeft' && k !== 'ArrowRight' && k !== 'Home' && k !== 'End') return;
    e.preventDefault();
    const n = all.length;
    const j = k === 'Home' ? 0 : k === 'End' ? n - 1 : (i + (k === 'ArrowRight' ? 1 : -1) + n) % n;
    plots.focus(all[j].id);
    document.getElementById(`ptab-${all[j].id}`)?.focus();
  }

  // middle click closes a tab
  function aux(e: MouseEvent, id: string, main: boolean) {
    if (e.button === 1 && !main) {
      e.preventDefault();
      plots.close(id);
    }
  }
</script>

<svelte:document onpointerdown={docDown} />
<svelte:window
  onkeydowncapture={winKey}
  onkeydown={(e) => {
    invertKey(e);
    colorKey(e);
  }}
  onresize={() => {
    if (addOpen) closeAdd(false);
    if (colorPick.open) colorPick.close(false);
  }}
/>

{#if addOpen}
  <div class="addmenu" data-ptab-menu="1" role="menu" aria-label="New plot tab" style="{addPlace}width:{ADD_W}px;" use:portal>
    <button type="button" data-sc="row" role="menuitem" class="additem" onclick={addGenePlot}><Icon name="chart-column" size={16} style="flex:0 0 auto;color:var(--sc-ink-2)" />Gene plot</button>
    {#if tier}
      <button type="button" data-sc="row" role="menuitem" class="additem" data-add-analysis="de" title={VIEWER_TEXT.temporaryTip} onclick={() => addAnalysis('de')}
        ><Icon name="play" size={16} style="flex:0 0 auto;color:var(--sc-ink-2)" /><span class="grow">{VIEWER_TEXT.de}</span><span class="ttag">{VIEWER_TEXT.temporary}</span></button
      >
      <button type="button" data-sc="row" role="menuitem" class="additem" data-add-analysis="score" title={VIEWER_TEXT.temporaryTip} onclick={() => addAnalysis('score')}
        ><Icon name="play" size={16} style="flex:0 0 auto;color:var(--sc-ink-2)" /><span class="grow">{VIEWER_TEXT.score}</span><span class="ttag">{VIEWER_TEXT.temporary}</span></button
      >
    {/if}
  </div>
{/if}

<div class="area">
  <div class="selrow" class:short={shortOn} bind:this={selRow}>
    <SelectionChip compact={fit.chipCount} bind:fullW={chipFullW} bind:countW={chipCountW} />
    {#if tier && selCount > 0}
      <button type="button" class="btn btn-sm devsrest" data-sc="btn-secondary" data-de-vs-rest use:needsPython onclick={() => analyze.openFor('de', 'selection')}>{VIEWER_TEXT.deVsRest}</button>
    {/if}
    <p class="pstate" class:cutfocus={colorFocusCut} aria-label="Plot state" title={stateText} bind:this={pstateEl}>
      {#each stateParts as [l, v, mono] (l)}{#if l === 'Color' && colorOn}<button
            type="button"
            class="ps psbtn"
            data-color-btn
            bind:this={colorBtn}
            aria-haspopup="listbox"
            aria-expanded={colorPick.open}
            aria-keyshortcuts={keyPrefs.single ? 'C' : undefined}
            aria-disabled={colorLocked || undefined}
            title={colorLocked ? COLOR_PICK_TEXT.locked : keyHint(COLOR_PICK_TEXT.name, 'color', keyPrefs.single)}
            onclick={clickColor}
            onfocus={colorFocus}
            onblur={() => (colorFocusCut = false)}
            onkeydown={colorBtnKey}>{l} <strong class:mono>{v}</strong></button
          >{:else}<span class="ps">{l} <strong class:mono>{v}</strong></span>{/if}{/each}
    </p>
    {#if colorPick.open && colorOn}<ColorPicker style={pickPlace} />{/if}
    <span class="visually-hidden" role="status" aria-live="polite" data-color-live>{colorPick.said}</span>
    {#if shortOn}<GeneShortcuts count={fit.n} lead={fit.lead} />{/if}
    <GeneSearch width={fit.gsW} />
  </div>
  <div class="frame">
    {#if !compact}
    <div class="strip" data-tabs="plot">
      <div role="tablist" aria-label="Plots" class="list">
        {#each all as t, i (t.id)}
          <span class="tabwrap" class:counted={'short' in t && !!t.short}>
            <button
              type="button"
              role="tab"
              id="ptab-{t.id}"
              data-sc="tab"
              class="tab"
              class:on={plots.current === t.id}
              class:x={!t.main}
              aria-selected={plots.current === t.id}
              tabindex={plots.current === t.id ? 0 : -1}
              title={t.tip}
              onclick={() => plots.focus(t.id)}
              onkeydown={(e) => onKey(e, i)}
              onauxclick={(e) => aux(e, t.id, t.main)}
            >
              {#if t.main}<Icon name="chart-scatter" size={16} />{:else if 'table' in t && t.table}<Icon name="table" size={16} />{/if}
              {#if 'short' in t && t.short}<ShortTitle parts={t.short} />{:else}<span class="label">{t.label}</span>{/if}
            </button>
            {#if !t.main}
              <button type="button" data-sc="btn-icon" class="close" aria-label="Close {t.label}" title="Close" onclick={() => plots.close(t.id)}>
                <Icon name="x" size={14} />
              </button>
            {/if}
          </span>
        {/each}
      </div>
      <span class="ptadd" data-ptab-add="1">
        <button
          bind:this={addBtn}
          type="button"
          data-sc="btn-ghost"
          class="addbtn"
          class:open={addOpen}
          aria-haspopup="menu"
          aria-expanded={addOpen}
          aria-label="New plot tab"
          title="New plot tab"
          disabled={!!pseudotime.drawing}
          onclick={toggleAdd}><Icon name="plus" size={16} /></button
        >
      </span>
    </div>
    {/if}

    <div class="pane" role="tabpanel" aria-label={act ? plots.label(act) : plots.mainLabel}>
      {#if !act}
        <CellPlot tabId={MAIN} controls={plots.mainControls} highlight={plots.mainHighlight} name={plots.mainLabel} />
      {:else if act.kind === 'color'}
        {#key act.id}<CellPlot tabId={act.id} controls={act.controls} highlight={act.highlight} name={plots.label(act)} />{/key}
      {:else if act.kind === 'expr'}
        {#key act.id}<CellPlot tabId={act.id} controls={exprControls(act.expr)} highlight={[]} name={plots.label(act)} geneY />{/key}
      {:else if act.kind === 'fitpreview'}
        <FitPreviewFigure step={act.step} />
      {:else if act.kind === 'genes'}
        {#key act.id}<GenesPlot tab={act} />{/key}
      {:else if act.kind === 'pca'}
        <PcaView />
      {:else if act.kind === 'variance'}
        <div class="startfig"><VarianceFigure data={act.data} /></div>
      {:else if act.kind === 'start'}
        {#if pseudotime.startPlot[act.step]}
          <div class="startfig"><StartFigure data={pseudotime.startPlot[act.step]} marker={pseudotime.startMarker(act.step)} /></div>
        {:else if pseudotime.startWhy[act.step]}
          <p class="gone">{pseudotime.startWhy[act.step]}</p>
        {/if}
      {:else if act.kind === 'profile' || act.kind === 'peaks'}
        {@const info = results.list.find((r) => r.key === act.key)}
        {#if info}
          <div class="startfig">
            {#key act.id}{#if act.kind === 'profile'}<ProfileFigure {info} size="full" />{:else}<PeakTimes {info} size="full" />{/if}{/key}
          </div>
        {/if}
      {:else if act.kind === 'enrichment'}
        {@const info = results.list.find((r) => r.key === act.key)}
        {#if info}{#key act.key}<EnrichmentView {info} />{/key}{/if}
      {:else if act.kind === 'dot'}
        <div class="fig">
          <div class="dotctl">
            <label class="lab">
              Group by
              <select name="dot-groupby" class="field" data-sc="field" value={act.groupby} onchange={(e) => (act.groupby = e.currentTarget.value)}>
                {#each groupCols.includes(act.groupby) ? groupCols : [act.groupby, ...groupCols] as c (c)}<option value={c}>{c}</option>{/each}
              </select>
            </label>
            <label class="lab">
              Genes
              <select name="dot-genes" class="field" data-sc="field" value={act.genes} onchange={(e) => setGenes(act, e.currentTarget.value as DotGenesMode)}>
                {#each GENE_MODES as [v, label] (v)}<option value={v}>{label}</option>{/each}
              </select>
            </label>
            {#if dotInfo}<span class="rowsctl"><DotRowsMenu info={dotInfo} identity={act.identity} column={act.groupby} /></span>{/if}
            <button type="button" data-sc="chip" class="tchip" class:on={act.swap} aria-pressed={act.swap} onclick={() => (act.swap = !act.swap)}>Swap axes</button>
            <button type="button" data-sc="chip" class="tchip" class:on={act.scale} aria-pressed={act.scale} title="Each gene scaled to 0–1" onclick={() => (act.scale = !act.scale)}>
              Scale per gene
            </button>
            {#if dotInfo}<span class="muted">{dotLayerText(dotInfo)}</span>{/if}
            <span class="grow" aria-hidden="true"></span>
            <button type="button" class="btn btn-sm" data-sc="btn-secondary" title="Snapshot · PNG only" onclick={() => pinFigure(plots.label(act))}>
              <Icon name="pin" size={16} />Pin
            </button>
          </div>
          {#if act.genes === 'custom'}
            <div class="custom" role="group" aria-label="Genes">
              {#each act.custom as g (g)}
                <span class="chip">
                  <span class="chiplabel" class:mono={geneLabels.keepMono(g)} title={geneLabels.tip(g)}>{geneLabels.short(g)}</span>
                  <button type="button" data-sc="btn-icon" class="chipx" aria-label="Remove {geneLabels.short(g)}" title="Remove" onclick={() => (act.custom = act.custom.filter((x) => x !== g))}>
                    <Icon name="x" size={14} />
                  </button>
                </span>
              {/each}
              <input
                name="dot-add-gene"
                class="field mono addgene"
                data-sc="field"
                type="text"
                placeholder="Add gene"
                aria-label="Add gene"
                autocomplete="off"
                bind:value={geneText}
                onchange={(e) => addGene(act, e.currentTarget.value)}
              />
              {#if notFound.length}<span class="muted">Not found · {notFound.join(', ')}</span>{/if}
              {#each topOne.filter((g) => !act.custom.includes(g)) as g (g)}
                <button type="button" class="btn btn-sm sugg" class:mono={geneLabels.keepMono(g)} data-sc="btn-secondary" aria-label="Add {geneLabels.short(g)}" title={geneLabels.tip(g)} onclick={() => addGene(act, g)}>
                  <Icon name="plus" size={14} />{geneLabels.short(g)}
                </button>
              {/each}
            </div>
          {/if}
          <div class="figbody">
            {#key act.id}
              <DotPlot
                bind:this={dot}
                resultKey={act.key}
                identity={act.identity}
                groupby={act.groupby}
                genes={dotGenes}
                size="full"
                swap={act.swap}
                scale={act.scale}
                legend
                selected={act.gene ?? plots.colorBy?.gene ?? null}
                onpick={(gene, newTab) => plots.pickGeneFromTab(act.id, gene, newTab)}
                ongroup={(column, group, newTab) => pickGroup(column, group, newTab, 'inspector')}
                onresolved={(genes, missing) => act.kind === 'dot' && resolved(act, genes, missing)}
              />
            {/key}
          </div>
        </div>
      {:else}
        <div class="fig">
          <div class="figcap">
            <span>{groupLabel(act.group)}{act.identity !== null ? ` · ${act.identity}` : ''}</span>
            {#if tabBrush}
              <span class="chip">
                <span class="chiplabel">{fmtInt(brushCount)} {brushCount === 1 ? 'gene' : 'genes'}</span>
                <button type="button" data-sc="btn-icon" class="chipx" aria-label="Clear gene filter" title="Clear" onclick={() => results.setBrush(act.key, act.group, act.identity, null)}>
                  <Icon name="x" size={14} />
                </button>
              </span>
            {/if}
            <span class="grow" aria-hidden="true"></span>
            <button type="button" class="btn btn-sm" data-sc="btn-secondary" title="Snapshot · PNG only" onclick={() => pinFigure(plots.label(act))}>
              <Icon name="pin" size={16} />Pin
            </button>
          </div>
          <div class="figbody" bind:this={figBody}>
            <Volcano
              bind:this={volcano}
              resultKey={act.key}
              group={act.group}
              identity={act.identity}
              size="full"
              selected={act.gene ?? plots.colorBy?.gene ?? null}
              padj={tabPadj}
              brush={tabBrush}
              bind:brushCount
              onbrush={(b) => results.setBrush(act.key, act.group, act.identity, b)}
              onpick={(gene, newTab) => {
                plots.pickGeneFromTab(act.id, gene, newTab);
              }}
            />
          </div>
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .area {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4) var(--sc-s-4);
  }
  /* the viewer tier's DE vs rest beside the selection chip (SPEC §3.3) */
  .devsrest {
    flex: 0 0 auto;
  }
  .additem .grow {
    flex: 1 1 auto;
  }
  /* Temporary (SPEC §3.2): the dashed tag */
  .ttag {
    flex: 0 0 auto;
    padding: 0 var(--sc-s-1-5);
    border: 1px dashed var(--sc-line-strong);
    border-radius: var(--sc-r-sm);
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    white-space: nowrap;
  }
  .selrow {
    position: relative;
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
    height: var(--sc-h-md);
    min-width: 0;
  }
  /* the selection chip gives way to the shortcuts (LayoutB selChipWrap: 28% with shortcuts, else 60%) */
  .selrow.short > :global(.chip) {
    max-width: 28%;
  }
  /* the shortcuts sit 8 px before the search (the row gap is 12) */
  .selrow > :global(.gss) {
    margin-right: calc(var(--sc-s-2) - var(--sc-s-3));
  }
  .pstate {
    flex: 1 1 0;
    min-width: 0;
    margin: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .ps + .ps {
    margin-left: var(--sc-s-4);
  }
  .pstate strong {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
  }
  .pstate strong.mono {
    font-family: var(--sc-font-mono);
  }
  /* the Color part: a button with the state text's look (the text stays where it was); hover and focus show
     surface-sunk */
  .psbtn {
    padding: 0 var(--sc-s-1);
    margin: 0 calc(-1 * var(--sc-s-1));
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    font: inherit;
    color: inherit;
    cursor: pointer;
  }
  .ps + .psbtn,
  .psbtn + .ps {
    margin-left: calc(var(--sc-s-4) - var(--sc-s-1));
  }
  .psbtn:not([aria-disabled='true']):hover,
  .psbtn:focus-visible,
  .psbtn[aria-expanded='true'] {
    background: var(--sc-surface-sunk);
  }
  /* the state text clips its overflow at the button's height: the ring goes inside (as tabs and segments do) */
  .psbtn:focus-visible {
    outline-offset: -2px;
  }
  /* the ellipsis hides the focused Color part: the ring goes around the state text instead */
  .pstate.cutfocus {
    outline: 2px solid var(--sc-focus);
    outline-offset: 2px;
  }
  /* locked while drawing a path: off, no hover */
  .psbtn[aria-disabled='true'],
  .psbtn[aria-disabled='true'] strong {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .ptadd {
    position: sticky;
    right: 0;
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    padding: 0 var(--sc-s-1);
  }
  .addbtn {
    box-sizing: border-box;
    width: var(--sc-h-sm);
    height: var(--sc-h-sm);
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    display: flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    color: var(--sc-ink-2);
    cursor: pointer;
  }
  .addbtn.open {
    background: var(--sc-surface-sunk);
  }
  .addbtn:disabled {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .addmenu {
    position: fixed;
    z-index: 90;
    width: 200px;
    box-sizing: border-box;
    padding: var(--sc-s-1);
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
  }
  .additem {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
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
  }
  .frame {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--sc-plot-bg);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-lg);
  }
  .strip {
    flex: 0 0 auto;
    display: flex;
    background: var(--sc-plottabs-bg, var(--sc-surface));
    /* the line is an inset shadow, so the active tab's mark paints over it without overflowing the strip (a negative
       margin did, and showed a vertical scrollbar); scroll only sideways when the tabs overflow */
    box-shadow: inset 0 -1px 0 var(--sc-plottabs-line, var(--sc-line-soft));
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: thin;
  }
  .list {
    display: flex;
    min-width: 0;
  }
  .tabwrap {
    position: relative;
    display: inline-flex;
    flex: 0 0 auto;
    max-width: 220px;
  }
  /* room for "Enrichment · " and " + 2 more" around a name */
  .tabwrap.counted {
    max-width: 320px;
  }
  .tab {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
    box-sizing: border-box;
    height: 32px;
    padding: 0 var(--sc-s-3);
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    line-height: 1;
    white-space: nowrap;
    color: var(--sc-plottab-ink, var(--sc-muted));
    cursor: pointer;
  }
  .tab.x {
    padding-right: 32px;
  }
  .tab.on {
    border-bottom-color: var(--sc-plottab-mark, var(--sc-accent));
    background: var(--sc-plottab-active-bg, transparent);
    box-shadow: var(--sc-tab-shadow, none);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-plottab-active-ink, var(--sc-ink));
  }
  .label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .close {
    position: absolute;
    right: 6px;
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
  .pane {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .chip {
    position: relative;
    display: inline-flex;
    align-items: center;
    height: var(--sc-h-sm);
    padding: 0 28px 0 var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface);
  }
  .chiplabel {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
  }
  .chipx {
    position: absolute;
    right: var(--sc-s-1);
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
  .fig {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-2) var(--sc-s-3) var(--sc-s-3);
  }
  .figcap {
    flex: 0 0 auto;
    min-height: var(--sc-h-sm);
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
  }
  .grow {
    flex: 1 1 auto;
  }
  .startfig {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-2) var(--sc-s-3) var(--sc-s-3);
  }
  .gone {
    margin: auto;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .figbody {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
  }
  .dotctl {
    flex: 0 0 auto;
    display: flex;
    align-items: flex-end;
    flex-wrap: wrap;
    gap: var(--sc-s-2) var(--sc-s-3);
    padding-bottom: var(--sc-s-2);
  }
  .lab {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
  }
  .lab select {
    width: auto;
    min-width: 128px;
    max-width: 220px;
  }
  .rowsctl {
    display: flex;
    margin-bottom: 2px;
  }
  .tchip {
    display: inline-flex;
    align-items: center;
    flex: 0 0 auto;
    box-sizing: border-box;
    height: var(--sc-h-sm);
    margin-bottom: 2px;
    padding: 0 var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface);
    color: var(--sc-ink);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
  }
  .tchip.on {
    border-color: var(--sc-ink);
    background: var(--sc-ink);
    color: var(--sc-on-accent);
  }
  .muted {
    margin-bottom: 6px;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    white-space: nowrap;
  }
  .custom {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sc-s-2);
    padding-bottom: var(--sc-s-2);
  }
  .custom .muted {
    margin-bottom: 0;
  }
  .addgene {
    width: 144px;
    height: var(--sc-h-sm);
    font-size: var(--sc-fs-sm);
  }
  .sugg {
    gap: var(--sc-s-1);
    padding: 0 var(--sc-s-2);
    font-size: var(--sc-fs-sm);
  }
</style>
