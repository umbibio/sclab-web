<!-- The hover readout over a plot (Mockups 2026-12-15 "Crosshair"): dashed lines from the pointer to the axes (1 px,
     dash 3 3, --sc-ink-2 at 50 %), a value pill on each axis at the line (--sc-ink, --sc-surface text, 11 px tabular),
     and a tooltip 12 px right of and below the pointer, flipped at the edges (a monospace head line, a grid of label and
     value rows, a color swatch, or one line). Tick labels a pill covers are hidden while it shows (designer 2026-12-15
     #5: covered with the plot background). Coordinates in the plot's own CSS px; it takes no pointer events. Nothing
     animates, so reduced motion needs nothing more. -->
<script module lang="ts">
  import type { Box } from '../../plot/labelBoxes';
  export interface ReadoutRow {
    label: string;
    value: string;
    /** a CSS color for a swatch before the value (a category's) */
    swatch?: string | null;
  }
  export interface ReadoutTip {
    /** the cell's barcode (monospace, medium) */
    head?: string;
    rows?: ReadoutRow[];
    /** one line instead of rows ("1,000–1,250 · 312 cells") */
    line?: string;
  }
  export interface Pill {
    axis: 'x' | 'y';
    /** px along the axis (x: left, y: top) */
    at: number;
    /** the axis line: x pills hang below this y, y pills end left of this x */
    pos: number;
    text: string;
    /** the axis' tick labels as drawn: the ones the pill covers are hidden while it shows */
    labels?: Box[];
  }
</script>

<script lang="ts">
  import { covered } from '../../plot/labelBoxes';

  let {
    w,
    h,
    pointer,
    lines = [],
    pills = [],
    tip = null,
  }: {
    w: number;
    h: number;
    pointer: { x: number; y: number } | null;
    /** crosshair segments */
    lines?: { x1: number; y1: number; x2: number; y2: number }[];
    pills?: Pill[];
    tip?: ReadoutTip | null;
  } = $props();

  let tw = $state(0);
  let th = $state(0);
  const GAP = 12;
  const tipStyle = $derived.by(() => {
    if (!pointer) return '';
    let x = pointer.x + GAP;
    let y = pointer.y + GAP;
    if (x + tw > w - 2) x = Math.max(2, pointer.x - GAP - tw);
    if (y + th > h - 2) y = Math.max(2, pointer.y - GAP - th);
    return `left:${Math.round(x)}px;top:${Math.round(y)}px`;
  });
  const snap = (v: number) => Math.round(v - 0.5) + 0.5;

  /** each pill's measured size */
  let pw = $state<number[]>([]);
  let ph = $state<number[]>([]);
  /** the tick labels under the pills (1 px of slack around each) */
  const masks = $derived.by(() => {
    if (!pointer) return [];
    const out: Box[] = [];
    pills.forEach((p, i) => {
      if (!p.labels?.length) return;
      const half = (p.axis === 'x' ? (pw[i] ?? 0) : (ph[i] ?? 0)) / 2;
      if (!(half > 0)) return;
      for (const b of covered(p.labels, p.axis, p.at - half, p.at + half)) out.push({ x: b.x - 1, y: b.y - 1, w: b.w + 2, h: b.h + 2 });
    });
    return out;
  });
</script>

{#if pointer && lines.length}
  <svg class="cross" width={w} height={h} aria-hidden="true">
    {#each lines as l, i (i)}
      <line x1={snap(l.x1)} y1={snap(l.y1)} x2={snap(l.x2)} y2={snap(l.y2)} />
    {/each}
  </svg>
{/if}
{#each masks as m, i (i)}
  <span class="mask" aria-hidden="true" style="left:{m.x}px;top:{m.y}px;width:{m.w}px;height:{m.h}px"></span>
{/each}
{#each pointer ? pills : [] as p, i (p.axis)}
  <span class="pill {p.axis}" aria-hidden="true" bind:offsetWidth={pw[i]} bind:offsetHeight={ph[i]} style={p.axis === 'x' ? `left:${Math.round(p.at)}px;top:${Math.round(p.pos + 2)}px` : `right:calc(100% - ${Math.round(p.pos - 2)}px);top:${Math.round(p.at)}px`}
    >{p.text}</span
  >
{/each}
{#if pointer && tip && (tip.head || tip.line || tip.rows?.length)}
  <div class="tip" role="tooltip" style={tipStyle} bind:clientWidth={tw} bind:clientHeight={th}>
    {#if tip.head}<div class="head">{tip.head}</div>{/if}
    {#if tip.line}<div class="line">{tip.line}</div>{/if}
    {#if tip.rows?.length}
      <div class="grid">
        {#each tip.rows as r, i (i)}
          <span class="lab">{r.label}</span>
          <span class="val">{#if r.swatch}<span class="sw" style="background:{r.swatch}"></span>{/if}{r.value}</span>
        {/each}
      </div>
    {/if}
  </div>
{/if}

<style>
  .cross {
    position: absolute;
    left: 0;
    top: 0;
    z-index: 3;
    pointer-events: none;
    overflow: visible;
  }
  .cross line {
    stroke: var(--sc-ink-2);
    stroke-opacity: 0.5;
    stroke-width: 1;
    stroke-dasharray: 3 3;
    shape-rendering: crispEdges;
  }
  .mask {
    position: absolute;
    z-index: 3;
    pointer-events: none;
    background: var(--sc-plot-bg);
  }
  .pill {
    position: absolute;
    z-index: 4;
    pointer-events: none;
    box-sizing: border-box;
    padding: 2px 4px;
    border-radius: 3px;
    background: var(--sc-ink);
    color: var(--sc-surface);
    font-size: 11px;
    line-height: 13px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .pill.x {
    transform: translateX(-50%);
  }
  .pill.y {
    transform: translateY(-50%);
  }
  .tip {
    position: absolute;
    z-index: 5;
    pointer-events: none;
    box-sizing: border-box;
    max-width: 320px;
    padding: var(--sc-s-1) var(--sc-s-2);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-sm);
    box-shadow: var(--sc-shadow-1, 0 1px 3px rgb(0 0 0 / 0.12));
    font-size: 12px;
    line-height: 16px;
    color: var(--sc-ink);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .head {
    font-family: var(--sc-font-mono);
    font-weight: var(--sc-fw-medium);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .grid {
    display: grid;
    grid-template-columns: auto auto;
    column-gap: var(--sc-s-3);
  }
  .lab {
    color: var(--sc-muted);
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .val {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    justify-content: flex-end;
    color: var(--sc-ink);
  }
  .sw {
    flex: 0 0 auto;
    width: 8px;
    height: 8px;
    border-radius: 2px;
  }
</style>
