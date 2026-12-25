<!-- A table view (docs/contracts/sclab-dev76-ui.md §3): the results table's grid (DataGrid) with virtual scrolling, no
     paging. The header line reads "1,000 of 24,512 rows" with "Download all" (the full table as CSV, results.table)
     when the view carries only part of it, else "24,512 rows" with "Download CSV". Alone in its entry it fills the pane;
     among sections it scrolls in a box of its own. -->
<script lang="ts">
  import type { ResultViewEntry } from '../../../backend';
  import { fmtNum } from '../../../state/resultKinds';
  import { resultViews, VIEWS_TEXT, type TableView, type ViewPath } from '../../../state/resultViews.svelte';
  import DataGrid, { type Cell, type GridColumn } from '../../common/DataGrid.svelte';
  import { windowOf } from './virtual';

  let { entry, path, view, fill = false }: { entry: ResultViewEntry; path: ViewPath; view: TableView; fill?: boolean } = $props();

  const cut = $derived(view.rows.length < view.total_rows);
  const key = $derived(resultViews.viewKey(entry, path));
  const busy = $derived(resultViews.downloading === key);

  const cellText = (v: unknown): string => {
    if (v === null || v === undefined) return '–';
    if (typeof v === 'number') return Number.isInteger(v) ? v.toLocaleString('en-US') : fmtNum(v);
    if (typeof v === 'object') return JSON.stringify(v);
    return String(v);
  };
  /** a column of numbers (its first value that isn't empty) is right-aligned */
  const numeric = (i: number) => typeof view.rows.find((r) => r[i] !== null && r[i] !== undefined)?.[i] === 'number';
  /** a track wide enough for the header and the first rows' text (each row is a grid of its own) */
  const track = (i: number) => {
    let n = view.columns[i].length;
    for (const r of view.rows.slice(0, 200)) n = Math.max(n, cellText(r[i]).length);
    return `minmax(${Math.min(Math.max(n, 4), 40) + 2}ch, 1fr)`;
  };
  const columns = $derived<GridColumn[]>(
    view.columns.map((name, i) => ({ name: `${i}:${name}`, label: name, at: i, w: track(i), right: i > 0 && numeric(i), mono: false, text: (v: Cell) => cellText(v) })),
  );

  let scroller = $state<HTMLDivElement>();
  let top = $state(0);
  let height = $state(0);
  /** a body row's height, measured once rows are in */
  let rowH = $state(33);
  $effect(() => {
    const el = scroller;
    if (!el) return;
    const sync = () => {
      top = el.scrollTop;
      height = el.clientHeight;
      const r = el.querySelector<HTMLElement>('[role="rowgroup"] [role="row"]');
      if (r && r.offsetHeight > 0) rowH = r.offsetHeight;
    };
    sync();
    el.addEventListener('scroll', sync, { passive: true });
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', sync);
      ro.disconnect();
    };
  });
  const win = $derived(windowOf(view.rows.length, top, height, rowH));
</script>

<div class="vt" class:fill>
  <div class="head">
    <span class="count sc-num">{VIEWS_TEXT.rows(view)}</span>
    <button type="button" data-sc="btn-ghost" class="link" disabled={busy} onclick={() => resultViews.download(entry, path)}>
      {cut ? VIEWS_TEXT.downloadAll : VIEWS_TEXT.downloadCsv}
    </button>
  </div>
  <div class="grid">
    <DataGrid
      bind:scroller
      label={view.title ?? entry.label}
      {columns}
      rows={view.rows.slice(win.start, win.end) as Cell[][]}
      first={win.start}
      total={view.rows.length}
      sort={null}
      full
      padTop={win.start * rowH}
      padBottom={(view.rows.length - win.end) * rowH}
    />
  </div>
</div>

<style>
  .vt {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .vt.fill {
    flex: 1 1 auto;
  }
  .head {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-md);
    padding: 0 var(--sc-s-4);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .grid {
    display: flex;
    flex-direction: column;
    min-height: 0;
    max-height: 480px;
  }
  .fill .grid {
    flex: 1 1 auto;
    max-height: none;
  }
  .link {
    height: 24px;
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
  .link:disabled {
    color: var(--sc-muted);
    cursor: default;
  }
</style>
