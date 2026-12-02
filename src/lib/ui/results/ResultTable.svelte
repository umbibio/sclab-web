<!-- Table block of a result view (ResultView.dc.html): search, its own scroll with a sticky sortable header, row count
     and paging. The server searches, sorts and pages (`result.table`, with the adj. p cut-off); with a box drawn on the
     volcano the group's rows are fetched once and filtered, searched, sorted and paged here (the server has no gene list). A row whose column has an entity type ("gene")
     is a button: click colors the main plot by it, Cmd/Ctrl+click opens a plot tab. -->
<script lang="ts">
  import type { ResultInfo, ResultTable } from '../../backend';
  import { fmtInt } from '../../state/clock.svelte';
  import { plots } from '../../state/plots.svelte';
  import { fmtCell, groupParts, kindOf } from '../../state/resultKinds';
  import { PAGE, results, type ResultViewState } from '../../state/results.svelte';
  import { toErrorInfo } from '../../state/runtime.svelte';
  import { steps } from '../../state/steps.svelte';
  import Icon from '../Icon.svelte';

  let {
    info,
    view,
    size,
    onentity,
  }: {
    info: ResultInfo;
    view: ResultViewState;
    size: 'compact' | 'full';
    /** a click on an entity cell: its column's type and value, true with Cmd/Ctrl */
    onentity: (type: string, value: string, newTab: boolean) => void;
  } = $props();

  const full = $derived(size === 'full');
  const kind = $derived(kindOf(info));
  const parts = $derived(groupParts(view.group));
  /** the sort the rows show: the clicked column, else the method's own order */
  const eff = $derived(view.sort !== null ? { column: view.sort, desc: view.desc } : kind.defaultSort(info));
  const cols = $derived(kind.columns.filter((c) => info.columns.some((x) => x.name === c.name) && (full || !c.full)));
  const grid = $derived(cols.map((c) => (full ? (c.wf ?? c.w) : c.w)).join(' '));
  /** entity type by column name (from the result, not the registry) */
  const entity = (name: string) => {
    const k = info.columns.find((x) => x.name === name)?.kind;
    return k && k !== 'number' && k !== 'text' ? k : null;
  };

  let data = $state.raw<(ResultTable & { tag: string }) | null>(null);
  let loading = $state(false);
  let error = $state('');
  let seq = 0;
  let scroller = $state<HTMLDivElement>();

  const tag = $derived(`${info.key}|${view.group}|${view.identity ?? ''}`);
  // a view mounted while Python is busy shows the page the result last showed
  const shown = $derived.by(() => {
    if (data && data.tag === tag) return data;
    const last = results.lastTable.get(info.key);
    return last && last.tag === tag ? last : null;
  });

  const brush = $derived(results.brushOf(info.key, view.group, view.identity));
  /** rows in the group before the cut-off, for "12 of 2,000 genes" */
  let groupTotal = $state<number | null>(null);

  const cmp = (a: string | number | null, b: string | number | null) => {
    if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1; // nulls last
    return typeof a === 'string' || typeof b === 'string' ? String(a).localeCompare(String(b)) : a - b;
  };

  /** The rows inside the box: all rows of the group, filtered, searched, sorted and paged here. */
  async function boxPage(b: NonNullable<typeof brush>, v: ResultViewState): Promise<ResultTable> {
    const [vol, all] = await Promise.all([results.volcano(info.key, v.group, v.identity), results.allRows(info, v)]);
    const inside = new Set<string>();
    for (let i = 0; i < vol.genes.length; i++) {
      if (vol.logfc[i] >= b.x0 && vol.logfc[i] <= b.x1 && vol.neglog10_padj[i] >= b.y0 && vol.neglog10_padj[i] <= b.y1) inside.add(vol.genes[i]);
    }
    const g = all.columns.indexOf(info.columns.find((c) => entity(c.name) === 'gene')?.name ?? 'gene');
    const q = v.q.trim().toLowerCase();
    let rows = all.rows.filter((r) => inside.has(String(r[g])) && (!q || String(r[g]).toLowerCase().includes(q)));
    const si = v.sort ? all.columns.indexOf(v.sort) : -1;
    if (si >= 0) {
      const sign = v.desc ? -1 : 1;
      rows = [...rows].sort((x, y) => sign * cmp(x[si], y[si]) || 0);
    }
    return { columns: all.columns, rows: rows.slice(v.offset, v.offset + PAGE), total: rows.length, offset: v.offset };
  }

  // fetch on any change of the view, the box or the list; while a step runs, Python is busy: wait (the old rows stay)
  $effect(() => {
    void results.gen;
    const t = tag;
    const b = brush;
    const v = $state.snapshot(view);
    if (steps.busy) return;
    const n = ++seq;
    loading = true;
    error = '';
    (b ? boxPage(b, v) : results.table(info, v)).then(
      (d) => {
        if (n !== seq) return;
        data = { ...d, tag: t };
        results.lastTable.set(info.key, data);
        loading = false;
        if (scroller) scroller.scrollTop = 0;
      },
      (e) => {
        if (n !== seq) return;
        loading = false;
        const err = toErrorInfo(e);
        if (err.type !== 'Stopped') error = `${err.type}: ${err.message.split('\n')[0]}`;
      },
    );
  });

  $effect(() => {
    void results.gen;
    const v = $state.snapshot(view);
    if (steps.busy || (v.padj === null && !brush)) {
      if (v.padj === null && !brush) groupTotal = null;
      return;
    }
    let live = true;
    results.groupSize(info, v).then(
      (m) => live && (groupTotal = m),
      () => {},
    );
    return () => (live = false);
  });

  // search: committed 250 ms after the last keystroke
  let text = $state('');
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    text = view.q;
  });
  function onInput(e: Event) {
    text = (e.currentTarget as HTMLInputElement).value;
    clearTimeout(timer);
    timer = setTimeout(() => results.setQuery(info.key, text), 250);
  }
  $effect(() => () => clearTimeout(timer));

  /** Column index in the response, per visible column. */
  const idx = $derived(cols.map((c) => (shown ? shown.columns.indexOf(c.name) : -1)));
  const entCol = $derived(cols.findIndex((c) => entity(c.name)));

  const rows = $derived(shown ? shown.rows : []);
  const total = $derived(shown?.total ?? 0);
  const count = $derived.by(() => {
    if (!shown) return '';
    if (total > PAGE) return `${fmtInt(shown.offset + 1)}–${fmtInt(shown.offset + rows.length)} of ${fmtInt(total)}`;
    const unit = total === 1 ? kind.unit[0] : kind.unit[1];
    if (groupTotal !== null && total < groupTotal) return `${fmtInt(total)} of ${fmtInt(groupTotal)} ${kind.unit[1]}`;
    return `${fmtInt(total)} ${unit}`;
  });
  const canPrev = $derived(view.offset > 0);
  const canNext = $derived(shown ? shown.offset + rows.length < total : false);
  const selectedGene = $derived(plots.colorBy?.gene ?? null);
  const emptyText = $derived(
    brush ? 'No genes in the box' : view.q.trim() ? 'No matches' : view.padj !== null ? `No genes at adj. p ≤ ${view.padj}` : `No ${kind.unit[1]}`,
  );

  function sortLabel(name: string) {
    return eff.column === name ? (eff.desc ? 'descending' : 'ascending') : 'none';
  }

  function pick(e: MouseEvent, row: (string | number | null)[]) {
    if (entCol < 0 || idx[entCol] < 0) return;
    const v = row[idx[entCol]];
    if (v === null) return;
    onentity(entity(cols[entCol].name)!, String(v), e.ctrlKey || e.metaKey);
  }
</script>

<div class="pane">
  <div class="bar" class:full>
    <span class="search">
      <input
        data-sc="field"
        type="search"
        class="field"
        value={text}
        oninput={onInput}
        placeholder={kind.searchPlaceholder}
        aria-label={kind.searchPlaceholder}
        autocomplete="off"
      />
      <Icon name="search" size={14} />
    </span>
  </div>
  <div class="scroll" bind:this={scroller} class:dim={loading && !!shown}>
    <div role="table" aria-label={info.name} aria-rowcount={total} class="tbl" class:full>
      <div role="row" class="row head" style="grid-template-columns:{grid}">
        {#each cols as c, i (c.name)}
          <span role="columnheader" aria-sort={sortLabel(c.name)} class="hcell" class:r={i > 0}>
            <button
              type="button"
              data-sc="btn-ghost"
              class="hbtn"
              class:on={eff.column === c.name}
              title={c.title ?? (c.short ? c.label(parts) : undefined)}
              onclick={() => results.sortBy(info.key, c.name, c.firstSort, kind.defaultSort(info))}
            >
              <span class="hlabel">{(!full && c.short) || c.label(parts)}</span>
              {#if eff.column === c.name}<Icon name={eff.desc ? 'arrow-down' : 'arrow-up'} size={12} />{/if}
            </button>
          </span>
        {/each}
      </div>
      <div role="rowgroup">
        {#each rows as r, ri (view.offset + ri)}
          {@const gv = entCol >= 0 && idx[entCol] >= 0 ? r[idx[entCol]] : null}
          {@const cur = gv !== null && selectedGene !== null && gv === selectedGene}
          {@const hov = gv !== null && results.hoverGene === gv}
          {#if entCol >= 0}
            <button type="button" data-sc="row" role="row" class="row body click" class:on={cur} class:hov aria-selected={cur} style="grid-template-columns:{grid}" onclick={(e) => pick(e, r)} onpointerenter={() => (results.hoverGene = gv === null ? null : String(gv))} onpointerleave={() => (results.hoverGene = null)}>
              {#each cols as c, i (c.name)}
                <span role="cell" class="cell" class:r={i > 0} class:mono={entity(c.name) === 'gene'}>{idx[i] < 0 ? '' : fmtCell(r[idx[i]], c.format)}</span>
              {/each}
            </button>
          {:else}
            <div role="row" class="row body" style="grid-template-columns:{grid}">
              {#each cols as c, i (c.name)}
                <span role="cell" class="cell" class:r={i > 0}>{idx[i] < 0 ? '' : fmtCell(r[idx[i]], c.format)}</span>
              {/each}
            </div>
          {/if}
        {/each}
      </div>
      {#if error}
        <p class="empty danger">{error}</p>
      {:else if shown && !rows.length}
        <p class="empty">{emptyText}</p>
      {/if}
    </div>
  </div>
  <div class="foot" class:full>
    <span class="count">{count}</span>
    {#if shown && total > PAGE}
      <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Previous rows" title="Previous rows" disabled={!canPrev} onclick={() => results.setOffset(info.key, view.offset - PAGE)}>
        <Icon name="chevron-left" size={16} />
      </button>
      <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Next rows" title="Next rows" disabled={!canNext} onclick={() => results.setOffset(info.key, view.offset + PAGE)}>
        <Icon name="chevron-right" size={16} />
      </button>
    {/if}
  </div>
</div>

<style>
  .pane {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .bar {
    flex: 0 0 auto;
    padding: var(--sc-s-2) var(--sc-s-3);
  }
  .bar.full {
    padding-inline: var(--sc-s-4);
  }
  .search {
    position: relative;
    display: block;
    max-width: 280px;
  }
  .search .field {
    height: var(--sc-h-sm);
    padding-left: 28px;
  }
  .search :global(svg) {
    position: absolute;
    left: 9px;
    top: 7px;
    color: var(--sc-muted);
    pointer-events: none;
  }
  .scroll {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    border-top: 1px solid var(--sc-line-soft);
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
    z-index: 1;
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
  .row.body {
    min-height: var(--sc-h-row);
    border: 0;
    border-top: 1px solid var(--sc-line-soft);
    background: var(--sc-surface);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-variant-numeric: tabular-nums;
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
  .cell.mono {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
  }
  .empty {
    padding: var(--sc-s-3) var(--sc-s-4);
    color: var(--sc-muted);
  }
  .empty.danger {
    color: var(--sc-danger-ink);
  }
  .foot {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    min-height: 40px;
    padding: var(--sc-s-1) var(--sc-s-1) var(--sc-s-1) var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .foot.full {
    padding-left: var(--sc-s-4);
  }
  .count {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
