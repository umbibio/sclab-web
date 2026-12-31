<!-- The genes view, a page level of a reference (specs genomes-gene-table.md): ← back, the title (Edit for a custom
     set), the muted line; the toolbar (Search genes with Find genes' ? rules, the count line, the selection count,
     All · None, Copy N gene IDs and ⋯ Copy actions: Copy names, Copy current IDs, Copy table, Download CSV); the table
     (DataGrid: a checkbox column, ID with its mark, Name, Description, Status and Current ID when a row needs them;
     highlights; only the rows in view drawn). A GO collection's terms: Term, ID, Genes; a row opens the term's genes.
     State: pg.level (state/genesView.svelte.ts); rules: src/lib/genesView.ts. -->
<script lang="ts" module>
  // the last input: a key or a pointer (the title's ring shows on a keyboard open only; set before the view mounts)
  let byKey = false;
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', () => (byKey = true), true);
    window.addEventListener('pointerdown', () => (byKey = false), true);
  }
</script>

<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { REF_TEXT as T } from '../../references';
  import { genomesPage as pg } from '../../state/genomesPage.svelte';
  import { GenesView, TermsView, type LevelView } from '../../state/genesView.svelte';
  import type { GeneRow } from '../../genesView';
  import DataGrid, { type Cell, type GridCheck, type GridColumn } from '../common/DataGrid.svelte';
  import Icon from '../Icon.svelte';
  import { windowOf } from '../results/views/virtual';
  import AllNone from '../workspace/AllNone.svelte';

  let { v }: { v: LevelView } = $props();
  const id = $props.id();

  const gv = $derived(v instanceof GenesView ? v : null);
  const tv = $derived(v instanceof TermsView ? v : null);
  const shown = $derived(v.shown);
  const total = $derived(gv ? gv.rows.length : (tv?.terms.length ?? 0));
  const query = $derived(v.query);
  const searching = $derived(!!query && query !== 'quote');
  const scope = $derived(v.scope);
  const off = $derived(v.copyOff);

  // ---- the virtual window (ViewTable's)
  let scroller = $state<HTMLDivElement>();
  let top = $state(0);
  let height = $state(0);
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
    // the terms' scroll, kept for the way back from a term
    const scrolled = () => {
      sync();
      if (tv) tv.scrollTop = el.scrollTop;
    };
    sync();
    el.addEventListener('scroll', scrolled, { passive: true });
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', scrolled);
      ro.disconnect();
    };
  });
  const win = $derived(windowOf(shown.length, top, height, rowH));

  // ---- opening: the focus to the title; back at the terms, to the term's row (and its scroll)
  let titleEl = $state<HTMLElement>();
  /** the title's focus ring: on a keyboard open (or Save) only */
  let titleRing = $state(false);
  async function focusTitle() {
    titleRing = byKey;
    await tick();
    titleEl?.focus();
  }
  $effect(() => {
    const key = v.key;
    void key;
    untrack(() => {
      void (async () => {
        const back = tv?.lastTerm;
        if (tv) tv.lastTerm = '';
        if (tv && scroller) {
          scroller.scrollTop = tv.scrollTop;
          top = scroller.scrollTop;
        }
        await tick();
        const row = back ? scroller?.querySelector<HTMLElement>(`[data-row="${CSS.escape(back)}"]`) : null;
        if (row) row.focus();
        else await focusTitle();
      })();
    });
  });

  // ---- the genes table
  const rowText = (r: GeneRow) => [r.name, r.id].filter(Boolean).join(', ') + (r.status ? `, ${T.statusWord[r.status].toLowerCase()}` : '');
  function tipOf(r: GeneRow, release: string): string {
    const head = r.name ? `${r.name} · ${r.id}` : r.id;
    const st = r.status === 'unknown' ? T.tipUnknown(release) : r.status === 'renamed' ? T.tipRenamed(release) : r.status === 'ambiguous' ? (r.targets.length ? T.tipAmbiguous(r.targets) : T.tipSeveral(release)) : '';
    return [head, r.desc, st].filter(Boolean).join('\n');
  }
  /** a track as wide as the longest text (in ch), clamped */
  const longest = (xs: Iterable<string>) => {
    let n = 0;
    for (const x of xs) n = Math.max(n, x.length);
    return n;
  };
  const geneColumns = $derived.by<GridColumn[]>(() => {
    if (!gv) return [];
    const rows = gv.rows;
    const cols = gv.cols;
    const marked = rows.some((r) => r.status === 'renamed' || r.status === 'ambiguous');
    const idW = `${Math.min(24, Math.max(4, longest(rows.map((r) => r.id)))) + (marked ? 4 : 2)}ch`;
    const rel = gv.release;
    const hl = (x: Cell) => gv.marks(String(x ?? ''));
    const out: GridColumn[] = [
      {
        name: 'id',
        label: T.colId,
        at: 0,
        w: idW,
        right: false,
        mono: true,
        text: (x) => String(x ?? ''),
        marks: hl,
        mark: (r) => {
          const s = gv.rows[r[5] as number]?.status;
          return s === 'renamed' ? { icon: 'arrow-right', label: T.markName.renamed, tone: 'muted' } : s === 'ambiguous' ? { icon: 'split', label: T.markName.ambiguous, tone: 'warn' } : null;
        },
        tip: (_x, r) => (r ? tipOf(gv.rows[r[5] as number], rel) : ''),
      },
    ];
    if (cols.name) out.push({ name: 'name', label: T.colName, at: 1, w: `clamp(96px, ${longest(rows.map((r) => r.name)) + 2}ch, 200px)`, right: false, mono: false, text: (x) => String(x ?? ''), marks: hl, tip: (x) => String(x ?? '') });
    if (cols.desc) out.push({ name: 'desc', label: T.colDescription, at: 2, w: 'minmax(200px, 1fr)', right: false, mono: false, text: (x) => String(x ?? ''), marks: hl, tip: (x) => String(x ?? '') });
    if (cols.status) out.push({ name: 'status', label: T.colStatus, at: 3, w: '104px', right: false, mono: false, text: (x) => String(x ?? ''), tone: (x) => (x === T.statusWord.renamed ? 'muted' : x ? 'warn' : ''), tip: statusTip });
    if (cols.current) out.push({ name: 'current', label: T.colCurrent, at: 4, w: idW, right: false, mono: true, muted: true, text: (x) => String(x ?? ''), marks: hl });
    return out;
  });
  /** a status word's glossary hover */
  const statusTip = (x: Cell) => {
    const k = (['unknown', 'renamed', 'ambiguous'] as const).find((s) => T.statusWord[s] === x);
    return k ? T.statusTip[k] : '';
  };
  const geneCells = (i: number): Cell[] => {
    const r = gv!.rows[i];
    return [r.id, r.name, r.desc, r.status ? T.statusWord[r.status] : '', r.current, i];
  };

  // ---- the terms table
  const termColumns = $derived.by<GridColumn[]>(() => {
    if (!tv) return [];
    const hl = (x: Cell) => tv.marks(String(x ?? ''));
    return [
      { name: 'term', label: T.colTerm, at: 0, w: 'minmax(200px, 1fr)', right: false, mono: false, text: (x) => String(x ?? ''), marks: hl, tip: (x) => String(x ?? '') },
      { name: 'id', label: T.colId, at: 1, w: `${longest(tv.terms.map((t) => t.id)) + 2}ch`, right: false, mono: true, muted: true, text: (x) => String(x ?? ''), marks: hl },
      { name: 'genes', label: T.colGenes, at: 2, w: '96px', right: true, mono: false, text: (x) => (typeof x === 'number' ? x.toLocaleString('en-US') : '') },
    ];
  });

  const columns = $derived(gv ? geneColumns : termColumns);
  const cells = $derived(shown.slice(win.start, win.end).map((i) => (gv ? geneCells(i) : [tv!.terms[i].name, tv!.terms[i].id, tv!.terms[i].genes.length])));

  // ---- selection and keys
  async function focusPos(to: number) {
    if (!gv) return;
    gv.cur = to;
    const el = scroller;
    if (el) {
      // the row's place under the sticky header (as tall as a row)
      const rowTop = (to + 1) * rowH;
      if (rowTop < el.scrollTop + rowH) el.scrollTop = rowTop - rowH;
      else if (rowTop + rowH > el.scrollTop + el.clientHeight) el.scrollTop = rowTop + rowH - el.clientHeight;
      top = el.scrollTop;
    }
    await tick();
    el?.querySelector<HTMLInputElement>(`[data-pos="${to}"] input`)?.focus();
  }
  const check = $derived.by<GridCheck | undefined>(() => {
    if (!gv) return undefined;
    const cur = Math.min(gv.cur, Math.max(0, shown.length - 1));
    return {
      on: (pos) => gv.selected.has(shown[pos]),
      label: (pos) => rowText(gv.rows[shown[pos]]),
      stop: cur >= win.start && cur < win.end ? cur : win.start,
      toggle: (pos, shift) => {
        gv.cur = pos;
        gv.toggle(shown[pos], shift);
      },
      key: (e, pos) => {
        const to = e.key === 'ArrowDown' ? pos + 1 : e.key === 'ArrowUp' ? pos - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? shown.length - 1 : -1;
        if (to < 0 || to >= shown.length || to === pos) return;
        e.preventDefault();
        void focusPos(to);
      },
    };
  });
  const picked = $derived(gv ? gv.picked.length : 0);
  const checks = $derived([...(picked < shown.length ? [{ on: false }] : []), ...(picked ? [{ on: true }] : [])]);

  // ---- the ⋯ menu: after an action, and on Escape inside it, the focus goes back to ⋯
  let moreEl = $state<HTMLButtonElement>();
  function act(fn: () => unknown) {
    v.menu = false;
    moreEl?.focus();
    void fn();
  }
  function menuKey(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    v.menu = false;
    moreEl?.focus();
  }

  // Escape through the page (genomesPage.escape(), the window's capture handler): the focus to ⋯ too
  let moreAsked = untrack(() => v.focusMore);
  $effect(() => {
    const n = v.focusMore;
    if (n === moreAsked) return;
    moreAsked = n;
    void tick().then(() => moreEl?.focus());
  });

  // ---- after Save from Edit: the focus to the title
  let titleAsked = untrack(() => (gv ? gv.focusTitle : 0));
  $effect(() => {
    const n = gv?.focusTitle ?? 0;
    if (n === titleAsked) return;
    titleAsked = n;
    void tick().then(focusTitle);
  });

  // ---- back
  async function back() {
    const s = gv?.src;
    const coll = tv?.coll;
    pg.levelBack();
    await tick();
    const sel = s?.kind === 'set' ? `[data-set="${CSS.escape(s.set)}"]` : s?.kind === 'component' ? `[data-ref-genes-link="${CSS.escape(s.genome)}"]` : coll ? `[data-set="${CSS.escape(coll)}"]` : '';
    if (sel) document.querySelector<HTMLElement>(sel)?.focus();
  }

  let fileInput = $state<HTMLInputElement>();
  function pickFile() {
    const f = fileInput?.files?.[0];
    if (fileInput) fileInput.value = '';
    if (f) void pg.loadLevelTable(f);
  }
</script>

<div class="lv" data-genes-view={gv ? gv.key : undefined} data-terms-view={tv ? tv.coll : undefined}>
  <header class="vhead">
    <button type="button" class="link" data-sc="link" data-gv-back onclick={() => void back()}>{v.back}</button>
    <div class="titlerow">
      <h2 class="title" class:ring={titleRing} tabindex="-1" title={v.title} bind:this={titleEl} data-gv-title>{v.title}</h2>
      {#if gv?.editable}
        <button type="button" class="btn btn-sm edit" data-sc="btn-secondary" data-gv-edit onclick={() => gv.set && pg.editSet(gv.set.id)}>{T.editView}</button>
      {/if}
    </div>
    <p class="mut line" data-gv-line>{v.line}</p>
  </header>

  <div class="bar">
    <span class="search">
      <input class="field q" data-sc="field" type="search" name="genes-view-search" spellcheck="false" autocomplete="off" aria-label={gv ? T.searchGenes : T.filterTerms} placeholder={gv ? T.searchGenes : T.filterTerms} value={v.search.text} oninput={(e) => v.search.set(e.currentTarget.value)} onkeydown={(e) => e.key === 'Enter' && v.search.run()} data-gv-search />
      <span class="help">
        <button type="button" class="icon-btn q-help" data-sc="btn-icon" aria-labelledby="{id}-help" data-gv-help onclick={(e) => e.currentTarget.focus()}><Icon name="circle-help" size={16} /></button>
        <span class="tip" role="tooltip" id="{id}-help">
          {#each T.findHelp as l (l)}<span>{l}</span>{/each}
        </span>
      </span>
    </span>
    <span class="count" role="status" data-gv-count>
      {#if gv && gv.tableState === 'reading'}{T.reading}
      {:else if query === 'quote'}{T.unclosedQuote}
      {:else if !total}<!-- "No genes" under the header says it -->
      {:else}{gv ? (searching ? T.ofGenes(shown.length, total) : T.genesCount(total)) : searching ? T.ofTerms(shown.length, total) : T.termsCount(total)}{#if gv}{#each ['renamed', 'ambiguous', 'unknown'] as const as k (k)}{#if gv.counts[k]}<span class="tail" class:warn={k !== 'renamed'} data-gv-tail={k}>{` · ${T.statusCount[k](gv.counts[k])}`}</span>{/if}{/each}{/if}{/if}
    </span>
    {#if gv}
      <span class="selpart">
        {#if picked}<span class="mut sc-num" data-gv-selected>{T.selected(picked)}</span>{/if}
        <AllNone label={T.genesLabel} {checks} onset={(on) => gv.setAll(on)} />
      </span>
    {/if}
    <span class="copyrow" class:push={!gv}>
      <button type="button" class="btn btn-sm copy" data-sc="btn-secondary" disabled={off} data-gv-copy onclick={() => void v.copyIds()}>{gv ? T.copyIds(off ? 0 : scope.rows.length) : T.copyTermIds(off ? 0 : scope.rows.length)}</button>
      <span class="rel">
        <button type="button" class="btn btn-sm more" data-sc="btn-secondary" aria-label={T.copyActions} title={T.copyActions} aria-haspopup="menu" aria-expanded={v.menu} disabled={off} data-gv-menu bind:this={moreEl} onclick={() => (v.menu = !v.menu)}><Icon name="ellipsis" size={14} /></button>
        {#if v.menu && !off}
          <div class="menu" role="menu" tabindex="-1" aria-label={T.copyActions} data-gv-menu-items onkeydown={menuKey}>
            <span class="mhead" role="presentation" data-gv-scope>{scope.kind === 'selected' ? T.scopeSelected(scope.rows.length) : scope.kind === 'shown' ? T.scopeShown(scope.rows.length) : T.scopeAll(scope.rows.length)}</span>
            {#if gv}
              {#if gv.cols.name}<button type="button" role="menuitem" data-gv-copy-names onclick={() => act(() => gv.copyNames())}>{T.copyNames}</button>{/if}
              {#if gv.cols.current}<button type="button" role="menuitem" data-gv-copy-current onclick={() => act(() => gv.copyCurrent())}>{T.copyCurrent}</button>{/if}
              <span class="sep" role="separator"></span>
              <button type="button" role="menuitem" data-gv-copy-table onclick={() => act(() => gv.copyTable())}>{T.copyTable}</button>
              <span class="sep" role="separator"></span>
              <button type="button" role="menuitem" data-gv-download onclick={() => act(() => gv.download())}>{T.downloadRows(scope.rows.length)}</button>
            {:else if tv}
              <button type="button" role="menuitem" data-gv-copy-names onclick={() => act(() => tv.copyNames())}>{T.copyNames}</button>
              <span class="sep" role="separator"></span>
              <button type="button" role="menuitem" data-gv-copy-table onclick={() => act(() => tv.copyTable())}>{T.copyTable}</button>
              <span class="sep" role="separator"></span>
              <button type="button" role="menuitem" data-gv-download onclick={() => act(() => tv.download())}>{T.downloadTerms(scope.rows.length)}</button>
              <button type="button" role="menuitem" data-gv-download-pairs onclick={() => act(() => tv.downloadPairs())}>{T.downloadPairs(scope.rows.length)}</button>
            {/if}
          </div>
        {/if}
      </span>
    </span>
  </div>

  {#if gv && gv.tableState === 'missing'}
    <div class="state">
      <span class="mut" role="status" data-gv-no-table>{T.noGeneTable(gv.componentName)}</span>
      {#if gv.canLoadTable}
        <button type="button" class="btn btn-sm" data-sc="btn-secondary" data-gv-load disabled={pg.loadingTable} onclick={() => fileInput?.click()}>{T.loadGeneTable}</button>
        <input bind:this={fileInput} class="hidden" type="file" name="genes-view-gene-table" accept=".tsv,.txt,.tab,.gtf,.gff,.gff3,.gz" onchange={pickFile} />
      {/if}
    </div>
  {:else if gv && gv.tableState === 'error'}
    <p class="warn state" role="alert" data-gv-table-error>{gv.tableError}</p>
  {/if}

  <div class="grid">
    <DataGrid
      bind:scroller
      label={v.title}
      {columns}
      rows={cells}
      first={win.start}
      total={shown.length}
      sort={v.sort ?? (tv ? { column: 'term', desc: false } : null)}
      onsort={(name) => v.sortBy(name)}
      entity={tv ? 1 : -1}
      onrow={(term) => pg.openTerm(term)}
      {check}
      fit
      message={!total ? T.noGenes : !shown.length ? T.noMatch : ''}
      padTop={win.start * rowH}
      padBottom={(shown.length - win.end) * rowH}
    />
  </div>
</div>

<style>
  .lv {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-5) var(--sc-s-4);
  }
  .lv > * {
    max-width: 1000px;
  }
  .vhead {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sc-s-half);
  }
  .link {
    min-height: 24px;
    padding: 0 var(--sc-s-1);
    margin-left: calc(-1 * var(--sc-s-1));
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font: inherit;
    font-size: var(--sc-fs-sm);
    cursor: pointer;
  }
  .titlerow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    align-self: stretch;
    min-width: 0;
  }
  /* as wide as its text (its focus ring hugs it, 2 px around), cut with an ellipsis when the row is too narrow */
  .title {
    flex: 0 1 auto;
    width: fit-content;
    min-width: 0;
    margin: calc(-1 * var(--sc-s-half));
    padding: var(--sc-s-half);
    border-radius: var(--sc-r-xs);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
  }
  /* the ring on a keyboard open only: a mouse open focuses the title without one */
  .title:focus,
  .title:focus-visible {
    outline: none !important;
  }
  .title.ring:focus-visible {
    outline: 2px solid var(--sc-focus) !important;
    outline-offset: 0;
  }
  .btn-sm {
    font-size: var(--sc-fs-sm);
  }
  .edit {
    flex: none;
    margin-left: auto;
  }
  .mut {
    color: var(--sc-muted);
  }
  .line {
    margin: 0;
    font-size: var(--sc-fs-sm);
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .search {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .q {
    width: 240px;
  }
  .help {
    position: relative;
    display: inline-flex;
  }
  .q-help {
    width: var(--sc-h-sm);
    height: var(--sc-h-sm);
  }
  .tip {
    position: absolute;
    top: 100%;
    left: 0;
    z-index: 5;
    display: none;
    flex-direction: column;
    gap: var(--sc-s-half);
    width: max-content;
    max-width: 280px;
    padding: var(--sc-s-1) var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
    color: var(--sc-ink);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    pointer-events: none;
  }
  .help:hover .tip,
  .help:focus-within .tip {
    display: flex;
  }
  .count {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .warn {
    color: var(--sc-warn-ink);
  }
  .selpart {
    display: inline-flex;
    align-items: baseline;
    gap: var(--sc-s-2);
    margin-left: auto;
    font-size: var(--sc-fs-sm);
  }
  .copyrow {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .copyrow.push {
    margin-left: auto;
  }
  .rel {
    position: relative;
    display: inline-flex;
  }
  .more {
    width: var(--sc-h-sm);
    padding: 0;
  }
  .menu {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    z-index: 30;
    display: flex;
    flex-direction: column;
    min-width: 220px;
    padding: var(--sc-s-1);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
  }
  .menu button {
    min-height: 32px;
    padding: 0 var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }
  .menu button:hover {
    background: var(--sc-surface-2);
  }
  .mhead {
    padding: var(--sc-s-1) var(--sc-s-2);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .sep {
    display: block;
    height: 1px;
    margin: var(--sc-s-1) 0;
    background: var(--sc-line-soft);
  }
  .state {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2);
    margin: 0;
    font-size: var(--sc-fs-sm);
  }
  .hidden {
    display: none;
  }
  .grid {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  @media (max-width: 599px) {
    .lv {
      padding: var(--sc-s-3);
    }
    .search {
      flex: 1 1 100%;
    }
    .q {
      flex: 1 1 auto;
      width: auto;
    }
    .count {
      flex: 1 1 auto;
    }
    .copyrow {
      flex: 1 1 100%;
    }
    .copy {
      flex: 1 1 auto;
    }
  }
</style>
