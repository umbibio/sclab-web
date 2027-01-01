<!-- Table block of a result view (ResultView.dc.html): search and Columns (the user's choice per result, kept for the
     session), its own scroll with a sticky sortable header, row count and paging. The server searches, sorts and pages (`result.table`, with the adj. p cut-off); with a box drawn on the
     volcano the group's rows are fetched once and filtered, searched, sorted and paged here (the server has no gene list). A row whose column has an entity type ("gene")
     is a button: click colors the cell plot in view by it (plots.pick), Cmd/Ctrl+click opens a plot tab. -->
<script lang="ts">
  import { isModClick } from '../../util/keys';
  import type { ResultInfo, ResultTable } from '../../backend';
  import { fmtCount } from '../../nb';
  import { fmtInt } from '../../state/clock.svelte';
  import { plots } from '../../state/plots.svelte';
  import { fmtCell, fmtNarrow, groupParts, kindOf } from '../../state/resultKinds';
  import { GENE_CUR_COL, GENE_DESC_COL, GENE_ID_COL, PAGE, results, type ResultViewState } from '../../state/results.svelte';
  import { GENE_ID_TEXT } from '../../state/geneLabels';
  import { geneLabels } from '../../state/geneLabels.svelte';
  import { toErrorInfo } from '../../state/runtime.svelte';
  import { steps } from '../../state/steps.svelte';
  import ColumnsMenu from '../common/ColumnsMenu.svelte';
  import DataGrid, { type GridColumn } from '../common/DataGrid.svelte';
  import Icon from '../Icon.svelte';
  import { PE_TEXT } from '../../periodic';

  let {
    info,
    view,
    size,
    onentity,
  }: {
    info: ResultInfo;
    view: ResultViewState;
    size: 'compact' | 'full';
    /** a click on an entity cell: its column's type and value, true with Cmd/Ctrl, the click (its keys) */
    onentity: (type: string, value: string, newTab: boolean, e: MouseEvent) => void;
  } = $props();

  const full = $derived(size === 'full');
  const kind = $derived(kindOf(info));
  const parts = $derived(groupParts(view.group));
  /** the sort the rows show: the clicked column, else the method's own order */
  const eff = $derived(view.sort !== null ? { column: view.sort, desc: view.desc } : kind.defaultSort(info));
  const cols = $derived(results.visibleColumns(info, size));
  /** what the Columns menu lists: every column the result has but the entity column (always shown) */
  /** a gene column's label columns (gene-names.md §6): "ID" when names come from a column, "Description" when the
   *  dataset has them; in the Columns menu */
  const hasGene = $derived(info.columns.some((x) => x.kind === 'gene'));
  const extraCols = $derived([
    ...(hasGene && geneLabels.named ? [{ name: GENE_ID_COL, label: 'ID' }] : []),
    ...(hasGene && geneLabels.cols.descs ? [{ name: GENE_DESC_COL, label: 'Description' }] : []),
    // a renamed gene's current id, while the dataset has id statuses (specs gene-aliases.md §4)
    ...(hasGene && geneLabels.hasStatus ? [{ name: GENE_CUR_COL, label: GENE_ID_TEXT.currentCol }] : []),
  ]);
  const choosable = $derived([
    ...kind.columns.filter((c) => info.columns.some((x) => x.name === c.name) && !entity(c.name)).map((c) => ({ name: c.name, label: c.label(parts) })),
    ...extraCols.map((c) => ({ name: c.name, label: c.label })),
  ]);
  const gc = $derived(results.geneColsOf(info.key));
  /** the hidden list the Columns menu shows: the result's, ID when off, Description unless on */
  const menuHidden = $derived([
    ...(results.hidden[info.key] ?? []),
    ...extraCols.filter((c) => (c.name === GENE_ID_COL ? !gc.id : c.name === GENE_DESC_COL ? !gc.desc : !gc.cur)).map((c) => c.name),
  ]);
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

  /** The rows inside the box, paged here. */
  async function boxPage(b: NonNullable<typeof brush>, v: ResultViewState): Promise<ResultTable> {
    const { columns, rows } = await results.boxRows(info, v, b);
    return { columns, rows: rows.slice(v.offset, v.offset + PAGE), total: rows.length, offset: v.offset };
  }

  /** What a search count depends on: the group, the search and the cut-off. */
  const searchKey = (v: ResultViewState) => JSON.stringify([v.group, v.identity, v.q.trim(), v.padj]);
  /** the search key of the rows shown */
  let shownKey = $state('');
  /** matches of the search without the cut-off, by search key */
  let matchAll = $state<{ key: string; n: number } | null>(null);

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
        shownKey = b ? '' : searchKey(v);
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
    const cut = v.padj !== null || !!brush || !!v.peak;
    if (steps.busy || !cut) {
      if (!cut) groupTotal = null;
      return;
    }
    let live = true;
    results.groupSize(info, v).then(
      (m) => live && (groupTotal = m),
      () => {},
    );
    return () => (live = false);
  });

  // a search within the cut-off: how many matches the cut-off hides (one more call, no rows)
  $effect(() => {
    void results.gen;
    const v = $state.snapshot(view);
    if (!v.q.trim() || v.padj === null || brush) {
      matchAll = null;
      return;
    }
    if (steps.busy) return;
    const key = searchKey(v);
    let live = true;
    results.matchesAll(info, v).then(
      (n) => live && (matchAll = { key, n }),
      () => {},
    );
    return () => (live = false);
  });
  /** matches above the cut-off, once both counts are for the search shown */
  const hiddenMatches = $derived(shown && matchAll && matchAll.key === shownKey ? Math.max(0, matchAll.n - shown.total) : 0);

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
  /** rows stand for genes (DE): the plot's gene is marked, hover links the volcano */
  const geneRows = $derived(entCol >= 0 && entity(cols[entCol].name) === 'gene');

  const rows = $derived(shown ? shown.rows : []);
  const total = $derived(shown?.total ?? 0);
  /** "· 6 of 8 columns" once the user hides one, as in Cells/Genes */
  const colsPart = $derived.by(() => {
    const h = menuHidden;
    const n = choosable.filter((c) => h.includes(c.name)).length;
    return n ? ` · ${fmtInt(choosable.length - n)} of ${fmtCount(choosable.length, 'column')}` : '';
  });
  const count = $derived.by(() => {
    if (!shown) return '';
    if (total > PAGE) return `${fmtInt(shown.offset + 1)}–${fmtInt(shown.offset + rows.length)} of ${fmtInt(total)}${colsPart}`;
    const unit = total === 1 ? kind.unit[0] : kind.unit[1];
    if (groupTotal !== null && total < groupTotal) return `${fmtInt(total)} of ${fmtInt(groupTotal)} ${kind.unit[1]}${colsPart}`;
    return `${fmtInt(total)} ${unit}${colsPart}`;
  });
  const canPrev = $derived(view.offset > 0);
  const canNext = $derived(shown ? shown.offset + rows.length < total : false);
  const selectedGene = $derived(plots.shownColor?.gene ?? null);
  /** Periodic genes' Periodic list of a run that found none: its own line, with "Show all" */
  const noneFound = $derived(info.kind === 'periodic_genes' && view.group === 'periodic' && info.periodic?.n_periodic === 0);
  const emptyText = $derived(
    hiddenMatches || noneFound ? '' : view.peak ? 'No matches' : brush ? 'No genes in the box' : view.q.trim() ? 'No matches' : view.padj !== null ? `No genes at adj. p ≤ ${view.padj}` : `No ${kind.unit[1]}`,
  );

  /** the registry's columns as the grid shows them; a gene column shows the symbol (the id in the tooltip), then the ID
   *  and Description columns when on */
  const gridCols = $derived.by<GridColumn[]>(() => {
    const out: GridColumn[] = [];
    cols.forEach((c, i) => {
      const gene = entity(c.name) === 'gene';
      const col: GridColumn = {
        name: c.name,
        label: (!full && c.short) || c.label(parts),
        title: c.title ?? (c.short ? c.label(parts) : undefined),
        at: idx[i],
        w: full ? (c.wf ?? c.w) : c.w,
        right: i > 0,
        mono: gene,
        text: (v) => (full ? fmtCell : fmtNarrow)(v, c.format, info.periodic?.t_units),
      };
      if (!gene) {
        out.push(col);
        return;
      }
      const id = (v: unknown) => (v === null ? '' : String(v));
      out.push({ ...col, text: (v) => geneLabels.short(id(v)), monoOf: (v) => geneLabels.keepMono(id(v)), tip: (v) => geneLabels.tip(id(v)), markOf: (v) => geneLabels.mark(id(v)) });
      const w = full ? 'minmax(112px,1fr)' : 'minmax(0,1fr)';
      if (extraCols.some((x) => x.name === GENE_ID_COL) && gc.id)
        out.push({ name: GENE_ID_COL, label: 'ID', at: idx[i], w, right: false, mono: true, muted: true, text: (v) => id(v) });
      if (extraCols.some((x) => x.name === GENE_DESC_COL) && gc.desc)
        out.push({ name: GENE_DESC_COL, label: 'Description', at: idx[i], w: full ? 'minmax(160px,2fr)' : 'minmax(0,1.5fr)', right: false, mono: false, muted: true, text: (v) => geneLabels.label(id(v)).description ?? '', tip: (v) => geneLabels.label(id(v)).description ?? '' });
      // filled only where it differs: a renamed gene's current id
      if (extraCols.some((x) => x.name === GENE_CUR_COL) && gc.cur)
        out.push({ name: GENE_CUR_COL, label: GENE_ID_TEXT.currentCol, at: idx[i], w, right: false, mono: true, muted: true, text: (v) => geneLabels.label(id(v)).current ?? '' });
    });
    return out;
  });
  /** the grid's entity column (the gene's own; the added label columns shift the others) */
  const gridEnt = $derived(entCol < 0 ? -1 : gridCols.findIndex((c) => c.name === cols[entCol].name));
</script>

<div class="pane">
  <div class="bar" class:full>
    {#if kind.searchPlaceholder}
      <span class="search">
        <input
          name="result-search"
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
    {/if}
    <ColumnsMenu
      small
      columns={choosable}
      hidden={menuHidden}
      onset={(c, h) => results.setHidden(info.key, c, h)}
      onshowall={() => results.showAll(info.key)}
    />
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
    entity={gridEnt}
    onrow={(v, e) => onentity(entity(cols[entCol].name)!, v, isModClick(e), e)}
    selected={geneRows ? selectedGene : null}
    hover={geneRows ? results.hoverGene : null}
    onhover={(g) => geneRows && (results.hoverGene = g)}
    message={error || (shown && !rows.length ? emptyText : '')}
    danger={!!error}
  >
    {#snippet after()}
      {#if noneFound && !error && shown && !shown.total}
        <p class="more" data-none>
          {PE_TEXT.none(Number(info.params.alpha))} ·
          <button type="button" data-sc="btn-ghost" class="link" onclick={() => results.setGroup(info.key, 'all')}>{PE_TEXT.showAll}</button>
        </p>
      {/if}
      {#if hiddenMatches && !error}
        <!-- also the empty state when every match is above the cut-off -->
        <p class="more">
          {fmtInt(hiddenMatches)} more above adj. p {view.padj} ·
          <button type="button" data-sc="btn-ghost" class="link" onclick={() => results.setPadj(info.key, null)}>Show all</button>
        </p>
      {/if}
    {/snippet}
  </DataGrid>
  <div class="foot" class:full>
    <span class="count sc-num">{count}</span>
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
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
  }
  .bar.full {
    padding-inline: var(--sc-s-4);
  }
  .search {
    position: relative;
    display: block;
    flex: 1 1 auto;
    min-width: 0;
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
  /* numbers right-aligned in tabular figures, at least 8 px apart (the grid's 4 px gap and this): "4.8e-186" next to a
     logFC no longer touches it */
  .pane :global(.row .cell.r) {
    padding-left: var(--sc-s-1);
    font-variant-numeric: tabular-nums;
  }
  .more {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    padding: var(--sc-s-2) var(--sc-s-4);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .link {
    height: 24px;
    margin: -4px 0;
    padding: 0 var(--sc-s-1);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-link);
    cursor: pointer;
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
