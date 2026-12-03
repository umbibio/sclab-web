<!-- A cell plot (Plot.dc.html): caption "<data> colored by <color> · N cells", the toolbar (Lasso and Box select not
     built; Pan, Reset view, Pin: a new view, or on a changed restored tab Update or New view; Save menu: PNG at the Views dpi or SVG), axis titles, the scatter and the legend
     (categories with counts, a click highlights one, Cmd/Ctrl+click adds; or a color bar with min and max).
     Fetches positions and colors for its controls (plotData caches them per dataset state); while a step runs it
     keeps what it shows and fetches once Python is free. Not built: Focus (no focus mode yet), the selection chip.
     `geneY`: the Gene Expression step's plot ("CD3E vs total_counts", see plots.exprControls): the gene on y, not
     pinnable.
     The main plot draws Guided Pseudotime's path and fitted curve over the cells, and while a path is being drawn the
     drawing toolbar (LayoutB drawing mode: Clear, Abandon, Finish) with the drag drawing instead of panning. -->
<script lang="ts">
  import type { PlotColor } from '../../backend';
  import { gradient } from '../../plot/colormaps';
  import { encode, fmtValue } from '../../plot/encode';
  import { fileSafe, savePng, saveSvg, type FigureSpec } from '../../plot/exportFigure';
  import { fmtInt } from '../../state/clock.svelte';
  import { colorRequest, coordsRequest, exprRequest, plotData, ZOOM_PENDING, type ColorRequest, type CoordsRequest, type Positions } from '../../state/plotData.svelte';
  import { axisIndex, basisName, componentName, embeddings, MAIN, plots, type PlotControls } from '../../state/plots.svelte';
  import { pseudotime } from '../../state/pseudotime.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { toErrorInfo } from '../../state/runtime.svelte';
  import NeedsLoad from '../workspace/NeedsLoad.svelte';
  import { steps } from '../../state/steps.svelte';
  import { toasts } from '../../state/toasts.svelte';
  import { ui } from '../../state/ui.svelte';
  import { sameState, views } from '../../state/views.svelte';
  import type { View } from '../../plot/render';
  import Icon from '../Icon.svelte';
  import Scatter from './Scatter.svelte';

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
  const overlays = $derived(isMain ? pseudotime.overlays(controls) : []);
  const pathTag = $derived(isMain ? pseudotime.tag(controls) : '');

  /** PNG resolution: the Views tab's (requirements §4.8: 50–1200, default 200; 100 = as on screen). */
  const DPI = $derived(views.dpi);
  /** the scatter's box inside the figure (Plot.dc.html: inset 52px 8px 28px 28px) */
  const BOX = { l: 28, t: 52, r: 8, b: 28 };
  /** legend rows drawn at most (the rest: "N more") */
  const LEGEND_MAX = 300;

  const creq = $derived(geneY ? exprRequest(controls) : coordsRequest(controls));
  const kreq = $derived(colorRequest(controls));
  const ckey = $derived(JSON.stringify(creq));
  const kkey = $derived(JSON.stringify(kreq));

  interface Shown {
    pos: Positions;
    color: PlotColor | null;
    /** the color asked for could not be read ("gene 'XIST' missing") */
    colorError: string;
  }
  let shown = $state.raw<Shown | null>(null);
  let error = $state('');
  let loading = $state(false);
  let seq = 0;

  const firstLine = (e: unknown) => toErrorInfo(e).message.split('\n')[0];

  // fetch for the controls and the dataset state; while a step runs, Python is busy: keep what is shown
  $effect(() => {
    const id = plotData.dataId();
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
    Promise.all([plotData.positions(id, r), color]).then(
      ([pos, col]) => {
        if (n !== seq) return;
        shown = { pos, color: col.c, colorError: col.e };
        error = '';
        loading = false;
      },
      (e) => {
        if (n !== seq) return;
        loading = false;
        const info = toErrorInfo(e);
        if (info.type !== 'Stopped') {
          error = firstLine(e);
          shown = null;
        }
      },
    );
  });

  /** its own derived: a recolor keeps the same positions, so Scatter keeps its hover index */
  const pos = $derived(shown?.pos ?? null);
  /** zoom is kept per controls and per positions: other data (a new dataset, a rerun step) fits again */
  const viewKey = $derived(pos ? `${ckey}|${pos.n}|${pos.x_range}|${pos.y_range}` : ckey);
  const color = $derived(shown?.color ?? null);
  const isGene = $derived(color?.kind === 'numeric' && !!color.gene);
  const scale = $derived(isGene ? (controls.gene?.colorscale ?? 'Oryel') : (controls.colorscale ?? 'viridis'));
  const emphasize = $derived(controls.emphasize_values);
  const enc = $derived(shown ? encode(shown.pos.n, color, { highlight, colorscale: scale, emphasize, gene: isGene }) : null);

  // ---------------------------------------------------------------- labels

  const meta = $derived(controls.data_key === 'metadata');
  /** obs scatters draw axis ticks; embeddings keep their axis titles only */
  const ticks = $derived<{ log: [boolean, boolean] } | null>(meta ? { log: [controls.log_axes_1, controls.log_axes_2] } : null);
  const title = $derived(
    geneY ? `${controls.selected_axes_2} vs ${controls.selected_axes_1}` : meta ? `${controls.selected_axes_1} × ${controls.selected_axes_2}` : basisName(controls.data_key),
  );
  const width = $derived(embeddings(dataset.summary).find((o) => o.key === controls.data_key)?.width ?? 0);
  const axisTitle = (key: string, log: boolean) => {
    if (meta) return `${key}${log ? ' (log)' : ''}`;
    const i = axisIndex(controls.data_key, key, width);
    return i >= 0 ? componentName(controls.data_key, i) : key;
  };
  const xLabel = $derived(axisTitle(controls.selected_axes_1, controls.log_axes_1));
  const yLabel = $derived(axisTitle(controls.selected_axes_2, controls.log_axes_2));
  /** the color as the caption names it: "<gene> · <layer>", the column, or "none" */
  const colorLabel = $derived.by(() => {
    const c = color;
    if (c?.kind === 'numeric' && c.gene) return `${c.gene} · ${c.layer_label ?? c.layer ?? 'X'}`;
    if (c) return c.column ?? '';
    const k = kreq;
    return k ? ('gene' in k ? k.gene : k.column) : 'none';
  });
  const legendTitle = $derived(color?.kind === 'numeric' && color.gene ? color.gene : (color?.column ?? ''));
  const nCells = $derived(shown ? fmtInt(shown.pos.n) : '');
  const legend = $derived(enc?.legend ?? { kind: 'none' as const });
  const vmin = $derived(legend.kind === 'continuous' ? fmtValue(legend.min) : '');
  const vmax = $derived(legend.kind === 'continuous' ? fmtValue(legend.max) : '');
  const catItems = $derived(legend.kind === 'categorical' ? legend.items.filter((it) => it.count > 0) : []);
  const note = $derived('missing' in creq ? creq.missing : error || (!shown && steps.busy ? 'Waiting for step' : ''));
  const aria = $derived(`${title}, colored by ${colorLabel}`);

  // ---------------------------------------------------------------- layout

  let figW = $state(0);
  let figH = $state(0);
  let legendW = $state(0);
  let toolsW = $state(0);
  /** an inspector tab floating over the plot: the legend moves left of it (LayoutB legendInset) */
  const inset = $derived(ui.inspCollapsed && ui.peek ? ui.inspW : 0);
  const reserve = $derived(legend.kind === 'none' ? 0 : legendW + 8);

  let scatter = $state<ReturnType<typeof Scatter>>();

  // ---------------------------------------------------------------- toolbar

  let menu = $state<'' | 'save' | 'pin'>('');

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
  const changed = $derived(!!link && !sameState(controls, (memo.view as View | null) ?? null, link.base));
  const pinOff = $derived(geneY || !shown || (!!linked && !changed));
  const pinTip = $derived(geneY ? "Can't pin · gene on an axis" : !shown ? 'Nothing to pin' : linked && !changed ? `Same as ${linked.spec.name}` : 'Pin view');

  function pinState() {
    const snap = scatter?.snapshot();
    const c = color;
    return {
      controls: { ...controls, gene: controls.gene ? { ...controls.gene } : null },
      zoom: (memo.view as View | null) ?? null,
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
    // drawing a path: Escape abandons, Enter finishes (not while typing in a field)
    if (drawing && !(e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]')) {
      if (e.key === 'Escape') {
        e.preventDefault();
        pseudotime.abandon();
      } else if (e.key === 'Enter' && pseudotime.vertices >= 3) {
        e.preventDefault();
        pseudotime.finish();
      }
    }
  }

  async function save(kind: 'png' | 'svg') {
    menu = '';
    const snap = scatter?.snapshot();
    if (!snap?.theme || !shown || !enc) return;
    const spec: FigureSpec = {
      w: figW,
      h: figH,
      box: { l: BOX.l, t: BOX.t },
      rect: snap.rect,
      view: snap.view,
      diameter: snap.diameter,
      opacity: snap.opacity,
      theme: snap.theme,
      x: shown.pos.x,
      y: shown.pos.y,
      enc,
      title,
      colorLabel,
      nCells,
      xLabel,
      yLabel,
      ticks: ticks?.log ?? null,
      legendTitle,
      vmin,
      vmax,
    };
    const file = fileSafe(name);
    toasts.push('info', kind === 'png' ? `Download started · ${file}.png · ${DPI} dpi` : `Download started · ${file}.svg`);
    try {
      if (kind === 'png') await savePng(file, spec, DPI);
      else saveSvg(file, spec);
    } catch (e) {
      toasts.push('error', `Can't save figure · ${firstLine(e)}`);
    }
  }
</script>

<svelte:document onpointerdown={docDown} onkeydown={docKey} />

<figure class="fig" bind:clientWidth={figW} bind:clientHeight={figH} style="--legend-inset:{inset}px;--tools-w:{toolsW}px">
  <figcaption class="cap">
    <strong class="title mono">{title}</strong>
    <span>colored by</span>
    <strong class="mono color">{colorLabel}</strong>
    {#if nCells}<span><span class="ink">{nCells}</span> cells</span>{/if}
    {#if shown?.colorError}<span class="warn"><NeedsLoad message={shown.colorError} /></span>{/if}
  </figcaption>

  <div class="box" style="inset:{BOX.t}px {BOX.r}px {BOX.b}px {BOX.l}px">
    {#if pos && enc}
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
        valueName={color ? legendTitle : ''}
        {memo}
        {overlays}
        ondraw={drawing ? (pts) => pseudotime.addStroke(pts) : null}
      />
    {/if}
  </div>


  <div class="tools" role="toolbar" aria-label="Plot tools" bind:clientWidth={toolsW}>
    <button type="button" data-sc="btn-icon" class="tb" aria-label="Lasso select" title="Lasso select · not built yet" disabled>
      <Icon name="lasso" size={16} />
    </button>
    <button type="button" data-sc="btn-icon" class="tb" aria-label="Box select" title="Box select · not built yet" disabled>
      <Icon name="square-dashed" size={16} />
    </button>
    <button type="button" data-sc="btn-icon" class="tb on" aria-label="Pan" title="Pan · drag · scroll to zoom" aria-pressed="true">
      <Icon name="move" size={16} />
    </button>
    <button type="button" data-sc="btn-icon" class="tb" aria-label="Reset view" title="Reset view" onclick={() => scatter?.resetView()}>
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
        disabled={!shown}
        onclick={() => (menu = menu === 'save' ? '' : 'save')}
      >
        <Icon name="download" size={16} />
      </button>
      {#if menu === 'save'}
        <div class="menu" role="menu" aria-label="Save figure">
          <button type="button" data-sc="row" role="menuitem" class="item" onclick={() => save('png')}>PNG · {DPI} dpi</button>
          <button type="button" data-sc="row" role="menuitem" class="item" onclick={() => save('svg')}>SVG</button>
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
        title={pseudotime.vertices < 3 ? 'Drag on the plot first' : 'Finish · Enter'}
        onclick={() => pseudotime.finish()}>Finish</button
      >
      <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled={!pseudotime.vertices} onclick={() => pseudotime.clear()}>Clear</button>
      <button type="button" class="btn btn-sm" data-sc="btn-secondary" title="Abandon · Escape" onclick={() => pseudotime.abandon()}>Abandon</button>
    </div>
  {:else if pathTag}
    <span class="ptag">{pathTag}</span>
  {/if}

  {#if shown}
    <span class="xlab">{xLabel}</span>
    <span class="ylab">{yLabel}</span>
  {/if}

  {#if legend.kind === 'categorical'}
    <div class="legend cat" bind:clientWidth={legendW} role="group" aria-label="Legend · {legendTitle}">
      <strong class="ltitle mono">{legendTitle}</strong>
      {#each catItems.slice(0, LEGEND_MAX) as it (it.k)}
        <button
          type="button"
          data-sc="btn-ghost"
          class="lrow"
          class:off={!it.on}
          aria-pressed={legend.highlighted && it.on}
          title={legend.highlighted && it.on ? 'Click: show all · Cmd/Ctrl+click: toggle' : 'Click: highlight · Cmd/Ctrl+click: add'}
          onclick={(e) => plots.toggleHighlight(it.k, e.ctrlKey || e.metaKey)}
        >
          <span class="sw" aria-hidden="true" style="background:{it.on ? `var(--sc-cat-${it.slot + 1})` : 'var(--sc-plot-na)'}"></span>
          <span class="llabel">{it.label}</span>
          <span class="lcount">{fmtInt(it.count)}</span>
        </button>
      {/each}
      {#if catItems.length > LEGEND_MAX}<span class="lmore">{fmtInt(catItems.length - LEGEND_MAX)} more</span>{/if}
      {#if legend.na}
        <span class="lrow static">
          <span class="sw" aria-hidden="true" style="background:var(--sc-plot-na)"></span>
          <span class="llabel">NA</span>
          <span class="lcount">{fmtInt(legend.na)}</span>
        </span>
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

  {#if note || (!shown && loading)}
    <p class="note" class:danger={!!error && !('missing' in creq)}>{#if note}<NeedsLoad message={note} />{:else}Loading{/if}</p>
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
    font-variant-numeric: tabular-nums;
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
    box-shadow: var(--sc-shadow-md, 0 2px 8px rgb(0 0 0 / 0.12));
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
    bottom: 40px;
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
  .xlab {
    position: absolute;
    bottom: var(--sc-s-1);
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
  .lrow.static {
    cursor: default;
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
</style>
