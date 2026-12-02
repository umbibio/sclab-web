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
  import DataGrid, { type GridColumn } from '../common/DataGrid.svelte';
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

  /** the registry's columns as the grid shows them */
  const gridCols = $derived<GridColumn[]>(
    cols.map((c, i) => ({
      name: c.name,
      label: (!full && c.short) || c.label(parts),
      title: c.title ?? (c.short ? c.label(parts) : undefined),
      at: idx[i],
      w: full ? (c.wf ?? c.w) : c.w,
      right: i > 0,
      mono: entity(c.name) === 'gene',
      text: (v) => fmtCell(v, c.format),
    })),
  );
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
  <DataGrid
    bind:scroller
    label={info.name}
    columns={gridCols}
    {rows}
    first={view.offset}
    {total}
    sort={eff}
    onsort={(name) => {
      const c = cols.find((x) => x.name === name);
      if (c) results.sortBy(info.key, c.name, c.firstSort, kind.defaultSort(info));
    }}
    {full}
    dim={loading && !!shown}
    entity={entCol}
    onrow={(v, e) => onentity(entity(cols[entCol].name)!, v, e.ctrlKey || e.metaKey)}
    selected={selectedGene}
    hover={results.hoverGene}
    onhover={(g) => (results.hoverGene = g)}
    message={error || (shown && !rows.length ? emptyText : '')}
    danger={!!error}
  />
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
