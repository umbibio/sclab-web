<!-- This computer tab (spec open-folders.md; state/localFolders.svelte.ts): the folders added on this computer (Folders ·
     Add folder… · a row each: name, its state, last used or Allow access, ×), then one of them browsed as Server files
     is: breadcrumb, "Files on this computer", the filter, Datasets only, the table (a virtual list: one tab stop, arrow
     keys inside; Name, Size and Modified sort), the foot. A row click selects into Selected data; a row's Open opens at
     once. Unsupported browsers never get here (Picker shows the off tab's panel). -->
<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { fmtSize } from '../../state/clock.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { FOLDERS_TEXT as T, localFolders as lf, type FolderRow, type SortKey } from '../../state/localFolders.svelte';
  import { picker } from '../../state/picker.svelte';
  import { lastUsed } from '../../state/s3.svelte';
  import { PLACE_TEXT } from '../../state/storagePlace.svelte';
  import { gb, WASM_LIMIT } from '../../sizing';
  import Icon from '../Icon.svelte';
  import { openSelected } from './SelectedData.svelte';

  /** the table's row height and box (ServerSource's), the rows kept beyond the view */
  const ROW_H = 44;
  const VIEW_H = 620;
  const OVER = 8;

  let addBtn: HTMLButtonElement | undefined = $state();
  let grid: HTMLDivElement | undefined = $state();
  let body: HTMLDivElement | undefined = $state();
  let listEl: HTMLUListElement | undefined = $state();
  let scrollTop = $state(0);
  /** the row with the keyboard focus, and its action (-1 the row, 0 Open, 1 Browse) */
  let fi = $state(0);
  let act = $state(-1);

  const kernel = $derived(lf.kernel);
  const rows = $derived(lf.rows);
  const first = $derived(Math.max(0, Math.floor(scrollTop / ROW_H) - OVER));
  const last = $derived(Math.min(rows.length, Math.ceil((scrollTop + VIEW_H) / ROW_H) + OVER));
  const shown = $derived(rows.slice(first, last));
  const view = $derived(lf.view);
  const panel = $derived(lf.panel);
  const listed = $derived(!!view && view.access === 'granted' && lf.status === 'listed' && lf.loaded > 0);
  /** one load at a time: a row's Open is off while a dataset opens or loads */
  const loading = $derived(dataset.opening ? `Loading ${dataset.opening.name}` : datasets.loadingNow || (dataset.pending ? `Loading ${dataset.pending.staged.name}` : ''));
  const zarrPicked = $derived(picker.folderSel?.kind === 'zarr');

  // sizes, dates and looks inside for the rows in view
  $effect(() => {
    if (shown.length) void lf.readMeta(shown);
  });
  // the focus stays on a row that exists
  $effect(() => {
    if (fi >= rows.length) fi = Math.max(0, rows.length - 1);
  });

  onMount(() => {
    // listed again when the window gets focus and when the tab is shown (scroll and selection kept)
    void lf.refresh();
    const onFocus = () => void lf.refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  });

  async function add() {
    if (await lf.add()) await focusTable();
    else addBtn?.focus();
  }
  async function allow(id: string, el?: HTMLElement) {
    if (await lf.allow(id)) {
      if (lf.viewId !== id) await lf.open(id);
      await focusTable();
    } else el?.focus();
  }
  async function focusTable() {
    fi = 0;
    act = -1;
    scrollTop = 0;
    await tick();
    if (body) body.scrollTop = 0;
    grid?.focus();
  }
  // Undo of a Remove: the restored folder's row gets the focus (its toast's button is gone)
  $effect(() => {
    const id = lf.focusFolder;
    if (!id) return;
    void tick().then(() => {
      listEl?.querySelector<HTMLButtonElement>(`button[data-folder="${CSS.escape(id)}"]`)?.focus();
      lf.focusFolder = null;
    });
  });

  async function remove(id: string, i: number) {
    lf.remove(id);
    await tick();
    const btns = listEl?.querySelectorAll<HTMLButtonElement>('button[data-folder]');
    const next = btns?.[Math.min(i, (btns?.length ?? 1) - 1)];
    if (next) next.focus();
    else addBtn?.focus();
  }

  async function enter(path: string[]) {
    await lf.go(path);
    await focusTable();
  }
  async function up() {
    const left = lf.path.at(-1);
    await lf.up();
    await tick();
    const i = left ? rows.findIndex((r) => r.name === left) : -1;
    setFocus(Math.max(0, i));
    grid?.focus();
  }

  function rowClick(r: FolderRow) {
    if (r.enters) void enter([...lf.path, r.name]);
    else void lf.click(r);
  }
  function rowOpen(r: FolderRow) {
    void lf.openRow(r, openSelected);
  }
  function rowBrowse(r: FolderRow) {
    void enter([...lf.path, r.name]);
  }
  /** a row's actions, in order (Open, Browse) */
  const acts = (r: FolderRow) => [r.opens && !r.off ? 'open' : '', r.browse ? 'browse' : ''].filter(Boolean) as ('open' | 'browse')[];

  function setFocus(i: number) {
    fi = Math.max(0, Math.min(rows.length - 1, i));
    act = -1;
    if (!body) return;
    const top = fi * ROW_H;
    if (top < body.scrollTop) body.scrollTop = top;
    else if (top + ROW_H > body.scrollTop + body.clientHeight) body.scrollTop = top + ROW_H - body.clientHeight;
  }

  function onKey(e: KeyboardEvent) {
    const r = rows[fi];
    const page = Math.max(1, Math.floor(VIEW_H / ROW_H) - 1);
    const keys: Record<string, () => void> = {
      ArrowDown: () => setFocus(fi + 1),
      ArrowUp: () => setFocus(fi - 1),
      Home: () => setFocus(0),
      End: () => setFocus(rows.length - 1),
      PageDown: () => setFocus(fi + page),
      PageUp: () => setFocus(fi - page),
      Backspace: () => void up(),
      ArrowRight: () => r && (act = Math.min(acts(r).length - 1, act + 1)),
      ArrowLeft: () => (act = Math.max(-1, act - 1)),
      Enter: () => r && doAct(r),
      ' ': () => r && act >= 0 && doAct(r),
    };
    const f = keys[e.key];
    if (!f) return;
    e.preventDefault();
    f();
  }
  /** A click in the table: the row under it (the grid owns the keyboard: one tab stop, onKey; a row's Open and Browse
   *  stop their own click). */
  function onGridClick(e: MouseEvent) {
    const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-i]');
    const i = el ? Number(el.dataset.i) : NaN;
    const r = rows[i];
    if (!r) return;
    fi = i;
    act = -1;
    if ((!r.greyed && !r.off) || r.enters) rowClick(r);
  }

  function doAct(r: FolderRow) {
    const a = act >= 0 ? acts(r)[act] : null;
    if (a === 'open') rowOpen(r);
    else if (a === 'browse') rowBrowse(r);
    else if (!r.greyed && !r.off) rowClick(r);
    else if (r.enters) rowClick(r);
  }

  const sortOf = (k: SortKey): 'ascending' | 'descending' | 'none' => (lf.sort.key === k ? (lf.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
  const notice = $derived(
    kernel
      ? 'Uploaded to the kernel · size check first, against kernel memory'
      : zarrPicked
        ? 'Read in place · opens view only · load to compute · not uploaded'
        : 'Loaded into browser memory · counts against the ' + gb(WASM_LIMIT) + ' limit · not uploaded',
  );
</script>

{#if lf.list.length}
  <div class="folders">
    <div class="fhead">
      <span id="folders-label" class="cap strong">{T.folders}</span>
      <button bind:this={addBtn} type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={add}>{T.add}</button>
    </div>
    <ul bind:this={listEl} aria-labelledby="folders-label">
      {#each lf.list as f, i (f.id)}
        {@const cur = lf.viewId === f.id}
        {@const label = lf.label(f.id)}
        {@const ask = f.access === 'prompt' || f.access === 'denied'}
        <li>
          <button type="button" class="rbtn" data-sc="row" data-folder={f.id} aria-current={cur} class:cur onclick={() => void lf.open(f.id)}>
            <Icon name="folder" size={16} style="color:var(--sc-muted);align-self:center" />
            <span class="mono name">{label}</span>
            {#if ask}<span class="tag">{PLACE_TEXT.notConnected}</span>{:else if f.access === 'not-found'}<span class="tag warn">{PLACE_TEXT.folderNotFound}</span>{/if}
            <span class="grow"></span>
            {#if !ask && f.access !== 'not-found'}<span class="cap">{lastUsed(f.used)}</span>{/if}
          </button>
          <button type="button" class="icon-btn sm" data-sc="btn-icon" aria-label={T.removeName(label)} title={T.removeTip} onclick={() => void remove(f.id, i)}>
            <Icon name="x" size={16} style="color:var(--sc-muted)" />
          </button>
        </li>
      {/each}
    </ul>
  </div>
{:else if lf.ready || !lf.supported}
  <div role="status" class="panel">
    <span class="pico"><Icon name="folder-open" size={16} /></span>
    <div class="ptext">
      <strong>{T.emptyTitle}</strong>
      <span class="cap sub">{kernel ? T.emptySubKernel : T.emptySub}</span>
      <span class="pacts"><button bind:this={addBtn} type="button" class="btn" data-sc="btn-primary" onclick={add}>{T.add}</button></span>
    </div>
  </div>
{/if}

{#if view && view.access === 'granted' && lf.status !== 'idle' && lf.status !== 'error'}
  <div class="crumbbar">
    <nav aria-label="Breadcrumb" class="crumbs">
      <ol>
        {#each lf.crumbs as c, i (c.path.join('/'))}
          {@const cur = i === lf.crumbs.length - 1}
          <li>
            {#if i > 0}<span class="sep" aria-hidden="true">/</span>{/if}
            <button type="button" class="btn crumb" class:cur data-sc="btn-quiet" aria-current={cur ? 'page' : undefined} disabled={cur} onclick={() => void enter(c.path)}>
              {c.label}
            </button>
          </li>
        {/each}
      </ol>
    </nav>
    {#if lf.status === 'listed'}
      <span class="catalog"><Icon name="info" size={16} style="color:var(--sc-muted)" />{T.bar}</span>
      <span class="search">
        <input name="picker-folder-filter" class="field" data-sc="field" type="search" placeholder="Filter" aria-label={T.filterName} bind:value={lf.q} />
        <Icon name="search" size={16} style="color:var(--sc-muted);position:absolute;left:8px;top:8px" />
      </span>
      <label class="only">
        <input name="picker-folder-only" type="checkbox" checked={lf.only} onchange={(e) => lf.setOnly(e.currentTarget.checked)} />
        {T.datasetsOnly}
      </label>
    {/if}
  </div>
{/if}

{#if lf.pathNote && listed}
  <p class="amber" role="status"><Icon name="triangle-alert" size={16} style="color:var(--sc-warn);flex:0 0 auto" />{lf.pathNote}</p>
{/if}

{#if listed}
  <div class="scroll">
    <div class="table">
      <div role="row" class="head grid">
        {#each [['name', 'Name'], ['', 'Format'], ['size', 'Size'], ['modified', 'Modified']] as [k, label] (label)}
          {#if k}
            <span role="columnheader" aria-sort={sortOf(k as SortKey)} class:r={k === 'size'}>
              <button type="button" class="sortbtn" onclick={() => void lf.sortBy(k as SortKey)}>
                {label}
                {#if lf.sort.key === k}<Icon name={lf.sort.dir === 'asc' ? 'arrow-up' : 'arrow-down'} size={14} />{/if}
              </button>
            </span>
          {:else}
            <span role="columnheader">{label}</span>
          {/if}
        {/each}
        <span role="columnheader"><span class="visually-hidden">Actions</span></span>
      </div>
      <!-- one tab stop: ↑ ↓ Home End Page Up Page Down move the row focus, Enter does the row's click, Backspace goes up,
           → ← reach Open and Browse -->
      <div
        bind:this={grid}
        role="grid"
        tabindex="0"
        aria-label={T.table}
        aria-rowcount={rows.length}
        aria-activedescendant={rows.length ? `frow-${fi}` : undefined}
        class="gridbox"
        onkeydown={onKey}
        onclick={onGridClick}
      >
        <div bind:this={body} class="body" style="max-height:{VIEW_H}px" onscroll={(e) => (scrollTop = e.currentTarget.scrollTop)}>
          <div style="height:{rows.length * ROW_H}px;position:relative">
            {#each shown as r, j (r.kind + r.name)}
              {@const i = first + j}
              {@const sel = lf.isSelected(r)}
              {@const live = !r.greyed && !r.off}
              <div
                id="frow-{i}"
                role="row"
                aria-rowindex={i + 1}
                aria-selected={sel}
                class="grid row"
                class:live
                class:sel
                class:focus={i === fi}
                data-sc={live ? 'row' : undefined}
                title={r.tip || undefined}
                style="top:{i * ROW_H}px"
                data-i={i}
              >
                <span role="gridcell" class="namecell">
                  <Icon name={r.kind === 'dir' ? 'folder' : 'file-text'} size={16} style="color:var(--sc-muted);flex:0 0 auto" />
                  <span class="nm" class:muted={!live}>{r.shown}{r.kind === 'dir' ? '/' : ''}</span>
                  {#if r.tag}<span class="tag">{r.tag}</span>{/if}
                </span>
                <span role="gridcell">{#if r.badge}<span class="badge" class:zarr={r.type === 'zarr'} class:maybe={r.maybe}>{r.badge}</span>{/if}</span>
                <span role="gridcell" class="r sc-num" class:faint={r.greyed}>{r.size != null ? fmtSize(r.size) : ''}</span>
                <span role="gridcell" class="cap sc-num">{r.modified != null && r.kind === 'file' ? new Date(r.modified).toISOString().slice(0, 10) : ''}</span>
                <span role="gridcell" class="acts">
                  {#if r.opens || (r.off && r.type !== 'dir')}
                    <button
                      type="button"
                      class="btn btn-sm"
                      class:kfocus={i === fi && act >= 0 && acts(r)[act] === 'open'}
                      data-sc="btn-secondary"
                      tabindex="-1"
                      aria-label="Open {r.shown}"
                      disabled={r.off || !!loading}
                      title={r.off ? T.kernelOff : loading || undefined}
                      onclick={(e) => {
                        e.stopPropagation();
                        rowOpen(r);
                      }}>Open</button
                    >
                  {/if}
                  {#if r.browse}
                    <button
                      type="button"
                      class="btn btn-sm"
                      class:kfocus={i === fi && act >= 0 && acts(r)[act] === 'browse'}
                      data-sc="btn-quiet"
                      tabindex="-1"
                      aria-label="Browse {r.shown}"
                      onclick={(e) => {
                        e.stopPropagation();
                        rowBrowse(r);
                      }}>Browse</button
                    >
                  {/if}
                </span>
              </div>
            {/each}
          </div>
        </div>
      </div>
    </div>
    {#if rows.length === 0}
      <p class="none">{T.noMatch}</p>
    {/if}
    <div class="foot">
      <span role="status" class="sc-num">{lf.sizing ? T.readingSizes(lf.sizing.done, lf.sizing.total) : lf.count}</span>
      {#if lf.more}<span class="amber-cap" role="status">{T.capped(lf.loaded)}</span>{/if}
    </div>
  </div>
{/if}

{#if view && view.access === 'granted' && lf.status === 'listing'}
  <div role="status" aria-label="Listing" class="skel">
    <span class="listing"><Icon name="loader-circle" size={16} spin style="color:var(--sc-run)" />{lf.counting != null ? T.listing(lf.counting) : 'Listing…'}</span>
    {#each [62, 48, 70, 40, 56] as w (w)}
      <div aria-hidden="true" class="grid srow">
        <span class="bar1" style="width:{w}%"></span><span class="bar1" style="width:70%"></span><span class="bar1" style="width:70%"></span><span class="bar1" style="width:70%"></span><span></span>
      </div>
    {/each}
  </div>
{/if}

{#if panel}
  <div role="status" class="panel">
    <span class="pico"><Icon name={panel.icon} size={16} /></span>
    <div class="ptext">
      <strong>{panel.title}</strong>
      {#if panel.actions.length}
        <span class="pacts">
          {#each panel.actions as a (a)}
            {#if a === 'allow'}
              <button type="button" class="btn btn-sm" data-sc="btn-primary" onclick={(e) => view && void allow(view.id, e.currentTarget)}>{PLACE_TEXT.allow}</button>
            {:else if a === 'choose'}
              <button type="button" class="btn btn-sm" data-sc="btn-primary" onclick={() => view && void lf.choose(view.id).then(async (ok) => { if (ok) await focusTable(); })}>{PLACE_TEXT.chooseFolder}</button>
            {:else if a === 'remove'}
              <button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={() => view && void remove(view.id, 0)}>{T.remove}</button>
            {:else}
              <button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={() => lf.retry()}>{PLACE_TEXT.retry}</button>
            {/if}
          {/each}
        </span>
      {/if}
    </div>
  </div>
{/if}

{#if lf.list.length}
  <p class="notice">
    <Icon name="info" size={16} style="color:var(--sc-muted);margin-top:2px" />
    <span>{notice}</span>
  </p>
{/if}

<style>
  .folders {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .fhead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sc-s-2);
  }
  .strong {
    font-weight: var(--sc-fw-semibold);
  }
  .folders ul {
    display: flex;
    flex-direction: column;
    max-height: calc(5 * (var(--sc-h-md) + 1px));
    overflow-y: auto;
  }
  /* focus rings inside the list's scroll box (one drawn outside is clipped at its edges): the rows, Allow access, × */
  .folders ul :focus-visible {
    outline-offset: calc(-1 * var(--sc-s-half));
  }
  .folders li {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .folders li + li {
    border-top: 1px solid var(--sc-line-soft);
  }
  .rbtn {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-1) var(--sc-s-3);
    min-height: var(--sc-h-md);
    padding: var(--sc-s-1) var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-md);
    background: transparent;
    cursor: pointer;
    text-align: left;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    color: var(--sc-ink);
  }
  .rbtn.cur {
    background: var(--sc-accent-soft);
  }
  .rbtn .name {
    font-weight: var(--sc-fw-semibold);
    overflow-wrap: anywhere;
  }
  .grow {
    flex: 1 1 auto;
  }
  .tag {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    padding: 0 var(--sc-s-1);
    border-radius: var(--sc-r-sm);
    border: 1px solid var(--sc-line);
    background: var(--sc-surface-sunk);
    color: var(--sc-ink-2);
    white-space: nowrap;
  }
  .tag.warn {
    border-color: var(--sc-warn-line);
    background: var(--sc-warn-soft);
    color: var(--sc-warn-ink);
  }
  .icon-btn.sm {
    width: var(--sc-h-sm);
    height: var(--sc-h-sm);
  }
  .crumbbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2) var(--sc-s-4);
    padding-top: var(--sc-s-1);
  }
  .crumbs {
    flex: 1 1 240px;
    min-width: 0;
  }
  .crumbs ol {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .crumbs li {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .sep {
    color: var(--sc-faint);
  }
  .crumb {
    padding: 0 var(--sc-s-1);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    color: var(--sc-link);
  }
  .crumb.cur,
  .crumb:disabled {
    background: transparent;
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
    cursor: default;
  }
  .catalog {
    flex: 1 1 auto;
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
  }
  .search {
    position: relative;
    display: block;
    flex: 0 1 220px;
    min-width: 160px;
  }
  .search .field {
    padding-left: var(--sc-s-8);
  }
  .only {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
    white-space: nowrap;
  }
  .amber {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    color: var(--sc-warn-ink);
  }
  .amber-cap {
    color: var(--sc-warn-ink);
    font-weight: var(--sc-fw-medium);
  }
  .scroll {
    overflow-x: auto;
  }
  .table {
    min-width: 760px;
  }
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 128px 72px 92px 132px;
    gap: var(--sc-s-4);
  }
  .head {
    padding: var(--sc-s-2) var(--sc-s-3);
    border-top: 1px solid var(--sc-line);
    border-bottom: 1px solid var(--sc-line);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-muted);
  }
  .sortbtn {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    padding: 0;
    border: 0;
    background: transparent;
    cursor: pointer;
    font: inherit;
    color: inherit;
  }
  .r {
    text-align: right;
  }
  .r .sortbtn {
    justify-content: flex-end;
    width: 100%;
  }
  .gridbox {
    position: relative;
    border-radius: var(--sc-r-md);
  }
  /* the table's focus ring inside its box (the scroll box clips one drawn outside), above the rows */
  .gridbox:focus-visible {
    outline-offset: calc(-1 * var(--sc-s-half));
  }
  .gridbox:focus-visible::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 1;
    border: var(--sc-s-half) solid var(--sc-focus);
    border-radius: inherit;
    pointer-events: none;
  }
  .body {
    overflow-y: auto;
    scrollbar-gutter: stable;
  }
  .row {
    position: absolute;
    left: 0;
    right: 0;
    box-sizing: border-box;
    align-items: center;
    height: 44px;
    padding: var(--sc-s-2) var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
    color: var(--sc-ink);
  }
  .row.live {
    cursor: pointer;
  }
  .row.sel {
    background: var(--sc-accent-soft);
  }
  .gridbox:focus-visible .row.focus {
    outline: 2px solid var(--sc-accent);
    outline-offset: -2px;
  }
  .kfocus {
    outline: 2px solid var(--sc-accent);
    outline-offset: 1px;
  }
  .faint {
    color: var(--sc-faint);
  }
  .namecell {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-width: 0;
  }
  .nm {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
  }
  .nm.muted {
    font-weight: var(--sc-fw-regular);
    color: var(--sc-faint);
  }
  .badge {
    display: inline-block;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    line-height: 16px;
    padding: 1px var(--sc-s-1-5);
    border-radius: var(--sc-r-sm);
    white-space: nowrap;
    border: 1px solid var(--sc-line);
    background: var(--sc-surface-sunk);
    color: var(--sc-ink-2);
  }
  .badge.zarr {
    border-color: var(--sc-view-line);
    background: var(--sc-view-soft);
    color: var(--sc-view-ink);
  }
  .badge.maybe {
    border-style: dashed;
  }
  .acts {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .none {
    padding: var(--sc-s-4);
    color: var(--sc-muted);
    text-align: center;
  }
  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2) var(--sc-s-3);
    min-height: var(--sc-h-md);
    padding: var(--sc-s-2) var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .skel {
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--sc-line);
  }
  .listing {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    font-size: var(--sc-fs-sm);
    color: var(--sc-run-ink);
  }
  .srow {
    align-items: center;
    height: 40px;
    padding: 0 var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
  }
  .bar1 {
    display: block;
    height: 10px;
    border-radius: var(--sc-r-xs);
    background: var(--sc-surface-sunk);
  }
  .panel {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-3);
    padding: var(--sc-s-4);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface-2);
    border: 1px solid var(--sc-line-soft);
  }
  .pico {
    display: flex;
    flex: 0 0 auto;
    padding-top: var(--sc-s-half);
    color: var(--sc-muted);
  }
  .ptext {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .sub {
    color: var(--sc-ink-2);
  }
  .pacts {
    display: flex;
    gap: var(--sc-s-2);
    padding-top: var(--sc-s-2);
  }
</style>
