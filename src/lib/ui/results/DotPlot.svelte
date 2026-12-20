<!-- Dot plot of a DE result (LayoutB deDot): per group of an obs column (default: the result's own), the genes' fraction
     expressing (dot size) and mean (color), from `result.dotplot` (sclab.tools.group_summary). Genes: the top N per
     contrast among those passing the result's adj. p cut-off (in bands over the gene blocks when grouped by the result's
     column), with a note when fewer pass, or a list. Group labels the main plot highlights are bold. mini = the result view in the
     inspector (cells fit the space); full = History & tables and the plot tab (22 px cells, the area scrolls), with the
     legend beside it when `legend`. Hover shows the numbers; a click on a dot or a gene acts like a table click
     (`onpick`), on a group label it highlights the group's cells (`ongroup`); true = Cmd/Ctrl. -->
<script lang="ts">
  import { isModClick } from '../../util/keys';
  import { fmtCount } from '../../nb';
  import type { DotPlotData } from '../../backend';
  import { cellCenter, dotLayout, dotMatrix, dotTarget, dotTheme, drawDot, DOT_PITCH, LEGEND_H, LEGEND_W, legendLabel, legendTicks, SIZE_STEPS, type DotDraw, type DotTheme } from '../../plot/dotFigure';
  import { gradient } from '../../plot/colormaps';
  import { fmtCell, fmtNum } from '../../state/resultKinds';
  import { dotTag, results, type DotGenes } from '../../state/results.svelte';
  import { plotData } from '../../state/plotData.svelte';
  import { plots } from '../../state/plots.svelte';
  import { toErrorInfo } from '../../state/runtime.svelte';
  import NeedsLoad from '../workspace/NeedsLoad.svelte';
  import { steps } from '../../state/steps.svelte';
  import { geneLabels } from '../../state/geneLabels.svelte';

  let {
    resultKey,
    identity,
    groupby = null,
    genes,
    size,
    swap = false,
    scale = false,
    legend = false,
    selected = null,
    onpick,
    ongroup,
    onresolved,
  }: {
    resultKey: string;
    identity: string | null;
    /** null: the result's group column */
    groupby?: string | null;
    genes: DotGenes;
    size: 'mini' | 'full';
    swap?: boolean;
    scale?: boolean;
    legend?: boolean;
    /** gene shown bold (the groups come from the main plot's highlight) */
    selected?: string | null;
    onpick: (gene: string, newTab: boolean) => void;
    ongroup: (column: string, group: string, newTab: boolean) => void;
    /** a custom list as the data names it (exact names, once each), and the names it lacks */
    onresolved?: (genes: string[], missing: string[]) => void;
  } = $props();

  const mini = $derived(size === 'mini');
  const tag = $derived(dotTag(resultKey, identity, groupby, genes));

  let data = $state.raw<(DotPlotData & { tag: string }) | null>(null);
  let loading = $state(false);
  let error = $state('');
  let seq = 0;

  /** the numbers of this request, else the last ones shown (stale while a step runs or the next ones load) */
  const shown = $derived(data && data.tag === tag ? data : (results.lastDot.get(tag) ?? data));

  // fetch when the request changes or the list reloads; while a step runs, Python is busy: wait
  $effect(() => {
    void results.gen;
    const t = tag;
    const req = { key: resultKey, identity, groupby, genes: $state.snapshot(genes) as DotGenes };
    if (steps.busy) return;
    const n = ++seq;
    loading = true;
    error = '';
    results.dotplot(req.key, req.identity, req.groupby, req.genes).then(
      (d) => {
        if (n !== seq) return;
        data = { ...d, tag: t };
        results.lastDot.set(t, d);
        loading = false;
        if ('custom' in req.genes) onresolved?.(d.genes, d.missing);
      },
      (e) => {
        if (n !== seq) return;
        loading = false;
        const info = toErrorInfo(e);
        if (info.type !== 'Stopped') error = `${info.type}: ${info.message.split('\n')[0]}`;
      },
    );
  });

  const M = $derived(shown ? dotMatrix(shown) : null);

  /** Group labels shown bold: the categories the main plot highlights (legend or group-label click) when it is colored by
   *  this plot's group column. The highlight holds category indices; the names come from the plot's colors. */
  let selGroups = $state.raw<string[]>([]);
  $effect(() => {
    const col = shown?.groupby;
    const by = plots.shownColor;
    const hl = [...plots.highlight];
    void results.gen;
    if (!col || by?.column !== col || !hl.length) {
      selGroups = [];
      return;
    }
    let live = true;
    plotData.color(plotData.dataId(), { column: col }).then(
      (c) => {
        if (live) selGroups = c.kind === 'categorical' ? hl.map((k) => c.categories[k]).filter((x) => x !== undefined) : [];
      },
      () => {
        if (live) selGroups = [];
      },
    );
    return () => {
      live = false;
    };
  });

  /** Top genes: when fewer pass the result's adj. p cut-off than asked for, a muted note under the plot. One contrast
   *  short: its numbers; several: how many and the fewest asked for, the numbers in the tooltip. */
  const cap = $derived.by(() => {
    const d = data && data.tag === tag ? data : null;
    if (!d || !('top' in genes) || genes.padj === null) return null;
    const short = d.short ?? [];
    if (!short.length) return null;
    const cut = `adj. p ≤ ${genes.padj}`;
    const gk = String(results.list.find((r) => r.key === resultKey)?.params.group_key ?? '');
    const title = short.map((x) => `${x.label}: ${x.found} of ${x.wanted}`).join(' · ');
    if (!d.genes.length) return { text: `No genes pass ${cut}`, title };
    if (short.length === 1) return { text: `${gk ? `${gk} ` : ''}${short[0].label} · ${short[0].found} of ${fmtCount(short[0].wanted, 'gene')} pass ${cut}`, title };
    return { text: `${fmtCount(short.length, 'group')} · fewer than ${fmtCount(short[0].wanted, 'gene')} pass ${cut}`, title };
  });

  let wrap = $state<HTMLDivElement>();
  let canvas = $state<HTMLCanvasElement>();
  let w = $state(0);
  let h = $state(0);
  let hover = $state<{ gi: number; ci: number } | null>(null);
  let pointer = $state(false);

  $effect(() => {
    if (!wrap) return;
    const ro = new ResizeObserver(() => {
      w = wrap!.clientWidth;
      h = wrap!.clientHeight;
    });
    ro.observe(wrap);
    w = wrap.clientWidth;
    h = wrap.clientHeight;
    return () => ro.disconnect();
  });

  let theme = $state.raw<DotTheme | null>(null);
  $effect(() => {
    if (canvas) theme = { ...dotTheme(canvas), show: (g) => geneLabels.short(g) };
  });

  /** a context to measure labels with */
  let measure: CanvasRenderingContext2D | null = null;
  const measurer = () => (measure ??= document.createElement('canvas').getContext('2d'));

  const L = $derived.by(() => {
    if (!M || !theme || w <= 0 || h <= 0) return null;
    const ctx = measurer();
    return ctx ? dotLayout(ctx, M, w, h, mini, swap, theme) : null;
  });

  function figure(t: DotTheme, live: boolean): DotDraw | null {
    if (!L || !M) return null;
    return { w: L.W, h: L.H, L, M, scale, selGene: selected, selGroups, hover: live ? hover : null, legend: false, theme: t };
  }

  $effect(() => {
    void [L, M, hover, scale, selected, selGroups, theme];
    const cv = canvas;
    const fig = theme ? figure(theme, true) : null;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    if (!fig) {
      cv.width = cv.height = 0;
      return;
    }
    cv.width = Math.round(fig.w * dpr);
    cv.height = Math.round(fig.h * dpr);
    const ctx = cv.getContext('2d');
    if (ctx) drawDot(ctx, dpr, fig);
  });

  /** The figure as it is now with its legend, to be drawn again at any scale (Pin: the PNG is drawn at the Views dpi,
   *  not resampled), and its size (CSS px). Holds the data and the theme of this moment. */
  export function snapshot(): { w: number; h: number; render: (ctx: CanvasRenderingContext2D, scale: number) => void } | null {
    if (!canvas || !M) return null;
    const t = { ...dotTheme(canvas), show: (g: string) => geneLabels.short(g) };
    const ctx = measurer();
    if (!ctx) return null;
    const lay = dotLayout(ctx, M, 0, 0, mini, swap, t);
    const fw = lay.cw + 16 + LEGEND_W;
    const fh = Math.max(lay.ch, LEGEND_H + 8);
    const fig: DotDraw = { w: fw, h: fh, L: { ...lay, W: fw, H: fh }, M, scale, selGene: selected, selGroups, hover: null, legend: true, theme: t };
    return { w: fw, h: fh, render: (c, s) => drawDot(c, s, fig, true) };
  }

  const local = (e: PointerEvent | MouseEvent) => {
    const r = canvas!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  function move(e: PointerEvent) {
    if (!L) return;
    const { x, y } = local(e);
    const t = dotTarget(L, x, y);
    pointer = !!t;
    const next = t?.kind === 'cell' ? { gi: t.gi, ci: t.ci } : null;
    if (next?.gi !== hover?.gi || next?.ci !== hover?.ci) {
      hover = next;
      if (shown) results.hoverGene = next ? shown.genes[next.gi] : null;
    }
  }

  function leave() {
    hover = null;
    pointer = false;
    if (results.hoverGene !== null) results.hoverGene = null;
  }

  function click(e: MouseEvent) {
    if (!L || !shown) return;
    const { x, y } = local(e);
    const t = dotTarget(L, x, y);
    if (!t) return;
    const newTab = isModClick(e);
    if (t.kind === 'cell') onpick(shown.genes[t.gi], newTab);
    else if (t.kind === 'gene') onpick(t.name, newTab);
    else ongroup(shown.groupby, t.name, newTab);
  }

  const tip = $derived.by(() => {
    if (!hover || !shown || !L || !M) return null;
    const { gi, ci } = hover;
    const k = gi * shown.groups.length + ci;
    const { x, y } = cellCenter(L, gi, ci);
    const flip = x > L.W - 170;
    return {
      gene: shown.genes[gi],
      lines: [`${shown.groupby} ${shown.groups[ci]}`, `${fmtCell(shown.fraction[k], 'pct')} expressing`, `${M.unit} ${fmtNum(shown.mean[k])}`],
      style: `${flip ? `right:${Math.round(L.W - x + 12)}px` : `left:${Math.round(x + 12)}px`};top:${Math.max(2, Math.round(y - 12))}px`,
    };
  });

  const note = $derived(error || '');
  const aria = $derived(shown ? `Dot plot, ${fmtCount(shown.genes.length, 'gene')} by ${shown.groupby}` : 'Dot plot');
</script>

<div class="dot" class:full={!mini}>
  <div class="main">
  <div class="wrap" bind:this={wrap} aria-busy={loading} onscroll={leave}>
    <div class="inner">
      <canvas bind:this={canvas} aria-label={aria} class:pick={pointer} style="width:{L?.W ?? 0}px;height:{L?.H ?? 0}px" onpointermove={move} onpointerleave={leave} onclick={click}></canvas>
      {#if tip}
        <div class="tip" role="tooltip" style={tip.style}>
          <strong title={geneLabels.tip(tip.gene)}>{geneLabels.short(tip.gene)}</strong>
          {#each tip.lines as l (l)}<span>{l}</span>{/each}
        </div>
      {/if}
    </div>
    {#if note}<p class="note danger"><NeedsLoad message={note} /></p>{/if}
  </div>
  {#if cap}<p class="cap" title={cap.title}>{cap.text}</p>{/if}
  </div>
  {#if loading && !error}
    <div class="computing" role="status">
      <span class="track" aria-hidden="true"><span class="sweep"></span></span>
      <span class="clabel">Computing</span>
    </div>
  {/if}
  {#if legend && M}
    <div class="legend" role="group" aria-label="Legend">
      <span class="head">% expressing</span>
      {#each SIZE_STEPS as f (f)}
        {@const dd = Math.max(2, 2 * 0.45 * DOT_PITCH * Math.sqrt(f))}
        <span class="lrow"><span class="box" aria-hidden="true"><span class="ldot" style="width:{dd.toFixed(1)}px;height:{dd.toFixed(1)}px"></span></span><span>{Math.round(f * 100)}%</span></span>
      {/each}
      <span class="head">{legendLabel(M, scale)}</span>
      <span class="grad" aria-hidden="true" style="background:{gradient('Oryel', 'to right')}"></span>
      <span class="ticks"><span>{legendTicks(M, scale)[0]}</span><span>{legendTicks(M, scale)[1]}</span></span>
    </div>
  {/if}
</div>

<style>
  .dot {
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 0;
    display: flex;
    gap: var(--sc-s-4);
  }
  .main {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .cap {
    flex: 0 0 auto;
    margin: 0;
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .wrap {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
  }
  .inner {
    position: relative;
    width: max-content;
    line-height: 0;
  }
  canvas {
    display: block;
  }
  canvas.pick {
    cursor: pointer;
  }
  .tip {
    position: absolute;
    z-index: 3;
    pointer-events: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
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
  .tip strong {
    font-family: var(--sc-font-mono);
    font-weight: var(--sc-fw-semibold);
  }
  .note {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    margin: 0;
    padding: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-muted);
    text-align: center;
    pointer-events: none;
  }
  .note.danger {
    color: var(--sc-danger-ink);
  }
  /* recompute: an inline "Computing" over the figure, no dialog (LayoutB deComputing) */
  .computing {
    position: absolute;
    inset: 0;
    z-index: 2;
    display: flex;
    align-items: flex-start;
    justify-content: flex-end;
    padding: var(--sc-s-2);
    background: rgba(255, 255, 255, 0.6);
  }
  .track {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    height: 2px;
    overflow: hidden;
    background: var(--sc-gray-4);
  }
  .sweep {
    display: block;
    width: 30%;
    height: 100%;
    background: var(--sc-run);
    animation: sc-sweep var(--sc-dur-sweep) linear infinite;
  }
  @media (prefers-reduced-motion: reduce) {
    .sweep {
      animation: none;
    }
  }
  .clabel {
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-muted);
  }
  .legend {
    flex: 0 0 152px;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-ink-2);
    font-variant-numeric: tabular-nums;
  }
  .head {
    display: block;
    margin-top: var(--sc-s-2);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
  }
  .lrow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .box {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
  }
  .ldot {
    display: block;
    border-radius: 50%;
    background: var(--sc-ink-2);
  }
  .grad {
    display: block;
    width: 120px;
    height: 10px;
    border-radius: var(--sc-r-sm);
  }
  .ticks {
    display: flex;
    justify-content: space-between;
    width: 120px;
  }
</style>
