<!-- The Enrichment view's plot (Enrichment.dc.html "Plot"): Dots = the top 20 terms by their best q (rows) × the lists
     shown (columns), size = genes found (GSEA: leading edge), color = −log10 q, faint when not significant, with its
     legend; Bars = per list its 8 terms with the lowest q, −log10 q, accent when significant. Numbers from
     `enrichment.view` (dots, bars, q_max, k_max); they follow every filter but Significant only. -->
<script lang="ts">
  import type { EnrichmentView } from '../../backend';
  import { qRampColor, qRampGradient } from '../../plot/colormaps';
  import { dotSize, fmtQ, lq, plural, sizeKeys } from '../../state/enrichment';

  let { view, fig, labels, short = labels }: { view: EnrichmentView; fig: 'dots' | 'bars'; labels: Record<string, string>; short?: Record<string, string> } = $props();

  const label = (id: string) => labels[id] ?? id;
  const head = (id: string) => short[id] ?? label(id);
  const qMax = $derived(Math.max(1, view.q_max));
  const kMax = $derived(Math.max(1, view.k_max));
  const nLists = $derived(Math.max(1, view.dots.lists.length));
  // 6 or more lists: fixed 72px columns (--sc-w-col-sm); heads rotate 45° when one is wider than its column, cut at
  // ROT_MAX with the full label in the tooltip
  const MANY = 6;
  const COL = 72;
  const ROT_MAX = 160;
  let ctx: CanvasRenderingContext2D | null | undefined;
  function textW(t: string): number {
    try {
      if (ctx === undefined) ctx = document.createElement('canvas').getContext('2d');
      if (ctx) {
        ctx.font = `500 12px ${getComputedStyle(document.body).fontFamily}`;
        return ctx.measureText(t).width;
      }
    } catch {
      ctx = null; // no canvas (server render, tests): the estimate below
    }
    return t.length * 7;
  }
  const many = $derived(view.dots.lists.length >= MANY);
  const headW = $derived(many ? Math.max(0, ...view.dots.lists.map((l) => textW(head(l)))) : 0);
  const rotate = $derived(many && headW > COL - 8);
  /** the rotated heads' rise (and overhang past the last column) */
  const rise = $derived(rotate ? Math.ceil(Math.min(ROT_MAX, headW) * Math.SQRT1_2) + 16 : 0);
  // one template for the head and every row (same width, no sideways overflow of its own): a rotated head starts at its
  // column's centre, so it overhangs the last column by the rise less half a column; that overhang is the trailing track
  const overhang = $derived(rotate ? Math.max(0, rise - Math.floor(COL / 2)) : 0);
  const colTpl = $derived(
    many ? `minmax(160px,260px) repeat(${nLists},var(--sc-w-col-sm))${overhang ? ` ${overhang}px` : ''}` : `minmax(160px,260px) repeat(${nLists},minmax(64px,96px))`,
  );
  const dotStyle = (k: number, q: number, sig: boolean) => {
    const d = dotSize(k, kMax);
    return `width:${d}px;height:${d}px;background:${qRampColor(lq(q) / qMax)};${sig ? '' : 'opacity:.35;'}`;
  };
  const keyStyle = (k: number) => {
    const d = dotSize(k, kMax);
    return `width:${d}px;height:${d}px;`;
  };
  const barCols = $derived(Math.max(1, Math.min(3, view.bars.length)));
</script>

{#if fig === 'dots'}
  <div class="dots">
    <div class="grid" role="img" aria-label="Top terms by list · dot size genes found · color −log10 q" >
      <div class="headrow" class:rot={rotate} style="grid-template-columns:{colTpl};{rotate ? `height:${rise}px` : ''}">
        <span class="corner"></span>
        {#each view.dots.lists as l (l)}
          <span class="colhead" title={label(l)}>{#if rotate}<span class="rt">{head(l)}</span>{:else}{head(l)}{/if}</span>
        {/each}
      </div>
      {#each view.dots.terms as t, i (`${t.collection}|${t.set_id}`)}
        <div class="row" style="grid-template-columns:{colTpl}">
          <span class="rowlabel" title="{t.set_name} · {t.set_id}">{t.set_name}</span>
          {#each view.dots.lists as l, j (l)}
            {@const c = view.dots.cells[i]?.[j] ?? null}
            <span class="cell">
              {#if c}
                <span class="dot" title="{label(l)} · {plural(c.k, 'gene', 'genes')} · q {fmtQ(c.q)}" style={dotStyle(c.k, c.q, c.significant)}></span>
              {:else}
                <span class="none" title="{label(l)} · not tested"></span>
              {/if}
            </span>
          {/each}
        </div>
      {/each}
    </div>
    <div class="legend" aria-label="Legend">
      <span class="ltitle">Genes found</span>
      {#each sizeKeys(kMax) as k (k)}
        <span class="litem sc-num"><span class="lcell"><span class="kdot" aria-hidden="true" style={keyStyle(k)}></span></span>{k.toLocaleString('en-US')}</span>
      {/each}
      <span class="ltitle gap">−log10 q</span>
      <span class="ramp" aria-hidden="true" style="background:{qRampGradient()}"></span>
      <span class="ends sc-num"><span>0</span><span>{qMax.toLocaleString('en-US')}</span></span>
      <span class="litem"><span class="lcell"><span class="faint" aria-hidden="true" style="background:{qRampColor(0.5)}"></span></span>Not significant</span>
    </div>
  </div>
{:else}
  <div class="bars" role="img" aria-label="Top terms per list by −log10 q" style="grid-template-columns:repeat({barCols},minmax(0,1fr))">
    {#each view.bars as p (p.list)}
      <div class="panel">
        <strong class="ptitle" title={label(p.list)}>{label(p.list)}</strong>
        {#each p.rows as b (`${b.collection}|${b.set_id}`)}
          <div class="barrow">
            <span class="blabel" title="{b.set_name} · q {fmtQ(b.q)}">{b.set_name}</span>
            <span class="track"><span class="bar" class:sig={b.significant} style="width:{Math.max(2, Math.round((lq(b.q) / qMax) * 100))}%"></span></span>
            <span class="bval sc-num">{lq(b.q).toFixed(1)}</span>
          </div>
        {/each}
        {#if !p.rows.length}<span class="muted">No terms</span>{/if}
      </div>
    {/each}
  </div>
{/if}

<style>
  .dots {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-6);
  }
  /* sideways only: the plot has at most 20 rows (enrichment.view's top 20 terms), so its height is the content's, head
     included, with no vertical scrollbar; the term labels stay on the left, the legend outside */
  .grid {
    flex: 0 1 auto;
    display: flex;
    flex-direction: column;
    min-width: 0;
    overflow-x: auto;
    overflow-y: hidden;
  }
  .headrow,
  .row {
    width: max-content;
    min-width: 100%;
    box-sizing: border-box;
  }
  .headrow {
    position: sticky;
    top: 0;
    z-index: 2;
    display: grid;
    align-items: end;
    padding-bottom: var(--sc-s-1);
    background: var(--sc-surface);
  }
  .corner {
    position: sticky;
    left: 0;
    z-index: 1;
    align-self: stretch;
    background: var(--sc-surface);
  }
  .colhead {
    padding: 0 var(--sc-s-half);
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    text-align: center;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* the rotated heads never widen the scroller: clipped at the head's box (clip, not hidden: the corner stays sticky) */
  .headrow.rot {
    overflow: clip;
  }
  .rot .colhead {
    position: relative;
    align-self: stretch;
    overflow: visible;
  }
  .rt {
    position: absolute;
    left: 50%;
    bottom: var(--sc-s-half);
    max-width: 160px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: left;
    transform: rotate(-45deg);
    transform-origin: 0 100%;
  }
  .row {
    display: grid;
    align-items: center;
    height: 16px;
  }
  .rowlabel {
    position: sticky;
    left: 0;
    z-index: 1;
    background: var(--sc-surface);
    min-width: 0;
    padding-right: var(--sc-s-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--sc-fs-sm);
    text-align: right;
    color: var(--sc-ink);
  }
  .cell {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 16px;
  }
  .dot,
  .kdot,
  .faint {
    display: block;
    border-radius: 50%;
  }
  .none {
    display: block;
    width: 0;
    height: 0;
  }
  .kdot {
    background: var(--sc-gray-8);
  }
  .faint {
    width: 10px;
    height: 10px;
    opacity: 0.35;
  }
  .legend {
    flex: 0 0 140px;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .ltitle {
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
  }
  .ltitle.gap {
    margin-top: var(--sc-s-3);
  }
  .litem {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1-5);
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    white-space: nowrap;
  }
  .lcell {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
  }
  .ramp {
    display: block;
    height: 10px;
    border-radius: var(--sc-r-xs);
  }
  .ends {
    display: flex;
    justify-content: space-between;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .bars {
    display: grid;
    gap: var(--sc-s-4) var(--sc-s-6);
    max-height: 340px;
    overflow: auto;
    scrollbar-gutter: stable;
  }
  .panel {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
  }
  .ptitle {
    padding-bottom: var(--sc-s-half);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .barrow {
    display: grid;
    grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) 36px;
    align-items: center;
    gap: var(--sc-s-1-5);
    height: 18px;
  }
  .blabel {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--sc-fs-sm);
    text-align: right;
  }
  .track {
    display: block;
    height: 10px;
  }
  .bar {
    display: block;
    height: 10px;
    border-radius: var(--sc-r-xs);
    background: var(--sc-gray-8);
  }
  .bar.sig {
    background: var(--sc-accent);
  }
  .bval {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    text-align: right;
  }
  .muted {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
</style>
