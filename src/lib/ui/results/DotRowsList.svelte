<!-- The Rows popover's content: "All" | "Compared", then every group of the column with its cells; the tested groups
     and the reference are tagged. Ticking or unticking makes it a custom choice (neither segment on). -->
<script lang="ts">
  import type { DotRows } from '../../backend';
  import { rowsOf, ROWS_TEXT, toggleRow, type Compared } from '../../plot/dotRows';
  import { fmtInt } from '../../state/clock.svelte';

  let {
    groups,
    cells,
    choice,
    compared,
    onchoose,
  }: {
    groups: string[];
    /** cells per group */
    cells: number[];
    choice: DotRows | undefined;
    /** null: not the result's group column, so there is nothing compared */
    compared: Compared | null;
    /** null: all groups */
    onchoose: (choice: DotRows | null) => void;
  } = $props();

  const now = $derived(rowsOf(choice, compared, groups));
  const kept = $derived(new Set(now.kept));
</script>

<div class="seg" role="radiogroup" aria-label="Rows">
  <button type="button" data-sc="seg" role="radio" aria-checked={now.mode === 'all'} class:on={now.mode === 'all'} onclick={() => onchoose(null)}>{ROWS_TEXT.all}</button>
  <button type="button" data-sc="seg" role="radio" aria-checked={now.mode === 'compared'} class:on={now.mode === 'compared'} disabled={!compared} onclick={() => onchoose({ mode: 'compared' })}>
    {ROWS_TEXT.compared}
  </button>
</div>
<div class="list">
  {#each groups as g, i (g)}
    <label data-sc="row" class="item">
      <input name="dot-row-{g}" type="checkbox" checked={kept.has(g)} onchange={() => onchoose(toggleRow(now.kept, groups, g))} />
      <span class="name" title={g}>{g}</span>
      {#if compared?.tested.has(g)}<span class="tag">{ROWS_TEXT.tested}</span>{/if}
      {#if compared?.reference === g}<span class="tag">{ROWS_TEXT.reference}</span>{/if}
      <span class="n">{fmtInt(cells[i])}</span>
    </label>
  {/each}
</div>

<style>
  .seg {
    flex: 0 0 auto;
    display: flex;
    height: var(--sc-h-md);
    margin: var(--sc-s-2);
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    flex: 1 1 0;
    box-sizing: border-box;
    height: 100%;
    padding: 0 var(--sc-s-3);
    border: 0;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    background: var(--sc-surface);
    color: var(--sc-ink);
  }
  .seg button + button {
    border-left: 1px solid var(--sc-line-strong);
  }
  .seg button.on {
    background: var(--sc-ink);
    color: var(--sc-on-accent);
  }
  .seg button:disabled {
    color: var(--sc-faint);
    cursor: default;
  }
  .list {
    min-height: 0;
    max-height: 320px;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: 0 var(--sc-s-1) var(--sc-s-1);
  }
  .item {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-row);
    padding: 0 var(--sc-s-2);
    border-radius: var(--sc-r-sm);
    font-size: var(--sc-fs-md);
    cursor: pointer;
  }
  .name {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tag,
  .n {
    flex: 0 0 auto;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .n {
    font-variant-numeric: tabular-nums;
  }
</style>
