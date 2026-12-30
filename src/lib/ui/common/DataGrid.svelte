<!-- The scrolling part of a paged table (result tables, Cells, Genes): its own scroll with a sticky sortable
     header and a sticky first column, then the rows. Columns carry what a click acts on: with `entity`, the row stands
     for that column's value (a gene) and is a button; a column with `act` makes its cells buttons that act on the
     column itself (an obs column: color by it). Search, count and paging belong to the caller. Without `onsort` the
     header is plain text; `padTop` / `padBottom` hold the place of rows left out (a caller's virtual scrolling). -->
<script lang="ts" module>
  export type Cell = string | number | null;

  export interface GridColumn {
    name: string;
    label: string;
    title?: string;
    /** index of the column in the rows; -1: not in the response (empty cells) */
    at: number;
    /** grid track */
    w: string;
    right: boolean;
    mono: boolean;
    text: (v: Cell) => string;
    /** per cell: monospace (instead of `mono`), a tooltip; the column muted (a gene's ID) */
    monoOf?: (v: Cell) => boolean;
    tip?: (v: Cell) => string;
    muted?: boolean;
    /** a true/false column drawn as a check: "True" a check, "False" nothing */
    check?: boolean;
    /** per cell: a gene id's mark after the text (GeneIdMark: renamed, ambiguous; null none) */
    markOf?: (v: Cell) => 'renamed' | 'ambiguous' | null;
    /** cells are buttons acting on the column; the tooltip */
    act?: string;
  }
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import { firstTerm } from '../../glossary';
  import { glossaryHover } from '../../state/glossary.svelte';
  import Icon from '../Icon.svelte';
  import GeneIdMark from './GeneIdMark.svelte';

  let {
    label,
    columns,
    rows,
    first,
    total,
    sort,
    onsort,
    full = false,
    dim = false,
    entity = -1,
    onrow,
    selected = null,
    hover = null,
    onhover,
    oncell,
    message = '',
    danger = false,
    after,
    scroller = $bindable(),
    padTop = 0,
    padBottom = 0,
  }: {
    label: string;
    columns: GridColumn[];
    rows: Cell[][];
    /** position of the first row (keys) */
    first: number;
    total: number;
    sort: { column: string; desc: boolean } | null;
    /** absent: the header is plain text (no sorting) */
    onsort?: (name: string) => void;
    full?: boolean;
    dim?: boolean;
    /** column (in `columns`) whose value the row stands for; the row is a button */
    entity?: number;
    onrow?: (value: string, e: MouseEvent) => void;
    selected?: string | null;
    hover?: string | null;
    onhover?: (value: string | null) => void;
    oncell?: (col: GridColumn, e: MouseEvent) => void;
    /** under the rows: empty or error */
    message?: string;
    danger?: boolean;
    /** under the rows, after the message (a note with an action) */
    after?: Snippet;
    scroller?: HTMLDivElement;
    /** px above and below the rows: the rows a virtual window leaves out */
    padTop?: number;
    padBottom?: number;
  } = $props();

  const grid = $derived(columns.map((c) => c.w).join(' '));
  const ent = $derived(entity >= 0 && entity < columns.length ? columns[entity] : null);

  const sortLabel = (name: string) => (sort?.column === name ? (sort.desc ? 'descending' : 'ascending') : 'none');
  const cellText = (c: GridColumn, r: Cell[]) => (c.at < 0 ? '' : c.text(r[c.at]));
  const cellMono = (c: GridColumn, r: Cell[]) => (c.monoOf && c.at >= 0 ? c.monoOf(r[c.at]) : c.mono);
  const cellTip = (c: GridColumn, r: Cell[]) => (c.tip && c.at >= 0 && r[c.at] !== null ? c.tip(r[c.at]) : undefined);
  const cellMark = (c: GridColumn, r: Cell[]) => (c.markOf && c.at >= 0 && r[c.at] !== null ? c.markOf(r[c.at]) : null);

  function pick(e: MouseEvent, r: Cell[]) {
    if (!ent || ent.at < 0) return;
    const v = r[ent.at];
    if (v !== null) onrow?.(String(v), e);
  }
</script>

{#snippet body(c: GridColumn, r: Cell[])}{@const m = cellMark(c, r)}{#if c.check}{@render mark(c, r)}{:else if m}<span class="ct">{cellText(c, r)}</span><GeneIdMark mark={m} />{:else}{cellText(c, r)}{/if}{/snippet}

{#snippet mark(c: GridColumn, r: Cell[])}
  {#if c.at >= 0 && r[c.at] === 'True'}<span class="tick" role="img" aria-label="True"><Icon name="check" size={14} /></span>{/if}
{/snippet}

<div class="scroll" bind:this={scroller} class:dim>
  <div role="table" aria-label={label} aria-rowcount={total} class="tbl" class:full>
    <div role="row" class="row head" style="grid-template-columns:{grid}">
      {#each columns as c (c.name)}
        {@const term = firstTerm(c.title ?? c.label)}
        <span role="columnheader" aria-sort={sortLabel(c.name)} class="hcell" class:r={c.right}>
          {#if onsort}
            <button type="button" data-sc="btn-ghost" class="hbtn" class:on={sort?.column === c.name} title={term ? undefined : c.title} use:glossaryHover={term} onclick={() => onsort(c.name)}>
              <span class="hlabel">{c.label}</span>
              {#if sort?.column === c.name}<Icon name={sort.desc ? 'arrow-down' : 'arrow-up'} size={12} />{/if}
            </button>
          {:else}
            <span class="hbtn plain" title={term ? undefined : c.title} use:glossaryHover={term}><span class="hlabel">{c.label}</span></span>
          {/if}
        </span>
      {/each}
    </div>
    <div role="rowgroup">
      {#if padTop > 0}<div class="pad" aria-hidden="true" style="height:{padTop}px"></div>{/if}
      {#each rows as r, ri (first + ri)}
        {#if ent}
          {@const gv = ent.at >= 0 ? r[ent.at] : null}
          {@const cur = gv !== null && selected !== null && gv === selected}
          {@const hov = gv !== null && hover === gv}
          <button
            type="button"
            data-sc="row"
            role="row"
            class="row body click"
            class:on={cur}
            class:hov
            aria-selected={cur}
            style="grid-template-columns:{grid}"
            onclick={(e) => pick(e, r)}
            onpointerenter={() => onhover?.(gv === null ? null : String(gv))}
            onpointerleave={() => onhover?.(null)}
          >
            {#each columns as c (c.name)}
              <span role="cell" class="cell" class:r={c.right} class:sc-num={c.right} class:mono={cellMono(c, r)} class:muted={c.muted} class:marked={!!cellMark(c, r)} title={cellTip(c, r)}>{@render body(c, r)}</span>
            {/each}
          </button>
        {:else}
          <div role="row" class="row body" style="grid-template-columns:{grid}">
            {#each columns as c (c.name)}
              {#if c.act && oncell}
                <!-- mouse shortcut; the plot's own controls are the keyboard path -->
                <button type="button" role="cell" tabindex="-1" class="cell act" class:r={c.right} class:sc-num={c.right} class:mono={c.mono} title={c.act} onclick={(e) => oncell(c, e)}
                  >{cellText(c, r)}</button
                >
              {:else}
                <span role="cell" class="cell" class:r={c.right} class:sc-num={c.right} class:mono={cellMono(c, r)} class:muted={c.muted} class:marked={!!cellMark(c, r)} title={cellTip(c, r)}>{@render body(c, r)}</span>
              {/if}
            {/each}
          </div>
        {/if}
      {/each}
      {#if padBottom > 0}<div class="pad" aria-hidden="true" style="height:{padBottom}px"></div>{/if}
    </div>
    {#if message}
      <p class="empty" class:danger>{message}</p>
    {/if}
    {@render after?.()}
  </div>
</div>

<style>
  .tick {
    display: inline-flex;
    vertical-align: middle;
    color: var(--sc-ink-2);
  }
  .scroll {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    border-top: 1px solid var(--sc-line-soft);
    /* --grid-bg: set by a host whose tables sit on a themed data surface (the inspector's result tables) */
    background: var(--grid-bg, transparent);
  }
  .scroll.dim .row.body {
    opacity: 0.6;
  }
  .tbl {
    width: max-content;
    min-width: 100%;
    font-size: var(--sc-fs-md);
  }
  .row {
    display: grid;
    gap: var(--sc-s-1);
    align-items: center;
    width: 100%;
    padding: 0 var(--sc-s-2);
    text-align: left;
  }
  .tbl.full .row {
    gap: var(--sc-s-3);
    padding: 0 var(--sc-s-4);
  }
  .row.head {
    position: sticky;
    top: 0;
    /* above the body's sticky first-column cells (z-index 1), which come later in the DOM */
    z-index: 2;
    height: var(--sc-h-row);
    background: var(--sc-surface-2);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  /* the first column stays in view when the table scrolls sideways */
  .row > :first-child {
    position: sticky;
    left: 0;
    z-index: 1;
    background: inherit;
  }
  /* it reaches the row's edge and carries the row's left padding itself, so that stays while scrolled */
  .tbl .row > :first-child {
    margin-left: calc(-1 * var(--sc-s-2));
    padding-left: var(--sc-s-2);
  }
  .tbl.full .row > :first-child {
    margin-left: calc(-1 * var(--sc-s-4));
    padding-left: var(--sc-s-4);
  }
  .row.body {
    min-height: var(--sc-h-row);
    border: 0;
    border-top: 1px solid var(--sc-line-soft);
    background: var(--grid-bg, var(--sc-surface));
    font-family: inherit;
    font-size: var(--sc-fs-md);
    color: var(--sc-ink);
  }
  .row.click {
    cursor: pointer;
  }
  .row.hov {
    background: var(--sc-surface-sunk);
  }
  .row.on {
    background: var(--sc-accent-soft);
  }
  .hcell {
    min-width: 0;
    display: flex;
  }
  .hcell.r {
    justify-content: flex-end;
  }
  .hbtn {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
    max-width: calc(100% + 2 * var(--sc-s-1));
    height: 24px;
    margin: 0 calc(-1 * var(--sc-s-1));
    padding: 0 var(--sc-s-1);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    line-height: 1;
    white-space: nowrap;
    color: var(--sc-muted);
    cursor: pointer;
  }
  .hbtn.plain {
    cursor: default;
  }
  .hbtn.on {
    color: var(--sc-ink);
  }
  .hlabel {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cell {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cell.r {
    text-align: right;
  }
  /* a gene id's mark after the text: the text is cut, the mark stays */
  .cell.marked {
    display: flex;
    align-items: center;
  }
  .ct {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cell.muted,
  .cell.mono.muted {
    color: var(--sc-muted);
    font-weight: var(--sc-fw-regular);
  }
  .cell.mono {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
  }
  .cell.act {
    align-self: stretch;
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }
  .cell.act.r {
    text-align: right;
  }
  .cell.act.mono {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
  }
  .cell.act:hover {
    color: var(--sc-link);
    text-decoration: underline;
  }
  .empty {
    padding: var(--sc-s-3) var(--sc-s-4);
    color: var(--sc-muted);
  }
  .empty.danger {
    color: var(--sc-danger-ink);
  }
</style>
