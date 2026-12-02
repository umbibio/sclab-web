<!-- Table block of a result view (ResultView.dc.html): search, its own scroll with a sticky sortable header, row count
     and paging. The server searches, sorts and pages (`result.table`). A row whose column has an entity type ("gene")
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

  // fetch on any change of the view or of the list; while a step runs, Python is busy: wait (the old rows stay)
  $effect(() => {
    void results.gen;
    const t = tag;
    if (steps.busy) return;
    const n = ++seq;
    loading = true;
    error = '';
    results.table(info, view).then(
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
    return `${fmtInt(total)} ${total === 1 ? kind.unit[0] : kind.unit[1]}`;
  });
  const canPrev = $derived(view.offset > 0);
  const canNext = $derived(shown ? shown.offset + rows.length < total : false);
  const selectedGene = $derived(plots.colorBy?.gene ?? null);

  function sortLabel(name: string) {
    return view.sort === name ? (view.desc ? 'descending' : 'ascending') : 'none';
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
              class:on={view.sort === c.name}
              title={c.title ?? (c.short ? c.label(parts) : undefined)}
              onclick={() => results.sortBy(info.key, c.name, c.firstSort)}
            >
              <span class="hlabel">{(!full && c.short) || c.label(parts)}</span>
              {#if view.sort === c.name}<Icon name={view.desc ? 'arrow-down' : 'arrow-up'} size={12} />{/if}
            </button>
          </span>
        {/each}
      </div>
      <div role="rowgroup">
        {#each rows as r, ri (view.offset + ri)}
          {@const cur = entCol >= 0 && idx[entCol] >= 0 && selectedGene !== null && r[idx[entCol]] === selectedGene}
          {#if entCol >= 0}
            <button type="button" data-sc="row" role="row" class="row body click" class:on={cur} aria-selected={cur} style="grid-template-columns:{grid}" onclick={(e) => pick(e, r)}>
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
        <p class="empty">{view.q.trim() ? 'No matches' : `No ${kind.unit[1]}`}</p>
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
