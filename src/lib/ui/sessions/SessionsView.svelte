<!-- Datasets › Sessions (spec §9 The cleanup view): every session in this browser, newest first (Last opened and Size
     sort). Columns: a checkbox, Name (the tag "Open" on this tab's, "In another tab" on a held one), Datasets, Last
     step, Last opened, Size (its stored copies together), Resume on hover or focus and ⋯ (Rename · Delete…). The bulk
     bar: "2 selected" · Delete… · Clear selection. Empty: "No sessions yet"; no match: "No sessions match" with Clear
     filter. Under the table, copies outside every session: "3 stored copies outside sessions · 1.2 GB" with Show. A
     resume with nothing open shows its progress (or failure) under the row's name. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { datasetsPage as dp } from '../../state/datasetsPage.svelte';
  import { sessions } from '../../state/sessions.svelte';
  import { datasetsCell, gbText, SESSION_TEXT as T, stepText, sessionDay, type SessionRecord } from '../../sessions';
  import { START_TEXT } from '../../startPage';
  import { whenText } from '../../storage/records';
  import Icon from '../Icon.svelte';

  const rows = $derived(sessions.tableRows);
  const picked = $derived(sessions.picked.filter((id) => rows.some((r) => r.id === id)));
  const pickable = $derived(rows.filter((r) => !sessions.openHere(r.id) && !sessions.others.has(r.id)));
  const allOn = $derived(pickable.length > 0 && pickable.every((r) => picked.includes(r.id)));

  function pick(id: string, on: boolean) {
    sessions.picked = on ? [...sessions.picked.filter((x) => x !== id), id] : sessions.picked.filter((x) => x !== id);
  }
  function pickAll(on: boolean) {
    sessions.picked = on ? pickable.map((r) => r.id) : [];
  }
  function sortBy(by: 'opened' | 'size') {
    sessions.sort = sessions.sort.by === by ? { by, desc: !sessions.sort.desc } : { by, desc: true };
  }
  function resume(rec: SessionRecord) {
    if (sessions.openHere(rec.id) || sessions.resumeOff(rec)) return;
    void sessions.resume(rec.id);
  }
  function toggle(e: MouseEvent, id: string) {
    e.stopPropagation();
    sessions.menu = sessions.menu === id ? null : id;
  }
  async function rename(id: string) {
    sessions.startRename(id, 'table');
    await tick();
    const f = document.querySelector<HTMLInputElement>(`[data-session-rename="${CSS.escape(id)}"]`);
    f?.focus();
    f?.select();
  }
  /** Enter saves, Esc cancels; focus goes back to the row's ⋯ (what opened the rename) */
  async function renameKey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault();
    const id = sessions.renaming?.id;
    if (e.key === 'Enter') await sessions.commitRename();
    else sessions.renaming = null;
    if (sessions.renaming) return; // an empty name: the field stays
    await tick();
    if (id) document.querySelector<HTMLElement>(`[data-session-more="${CSS.escape(id)}"]`)?.focus();
  }

  // a Resume that failed: focus on its first action (Retry, Open source again, …)
  $effect(() => {
    const f = sessions.failure;
    if (!f) return;
    void tick().then(() => document.querySelector<HTMLElement>(`[data-session-fail-act="${CSS.escape(f.id)}"]`)?.focus());
  });
  function rowKey(e: KeyboardEvent, rec: SessionRecord) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
      e.preventDefault();
      resume(rec);
    }
  }
  function winDown(e: PointerEvent) {
    if (sessions.menu && !(e.target as Element | null)?.closest?.('[data-session-menu]')) sessions.menu = null;
  }
  function show() {
    sessions.page = 'datasets';
    dp.seg = 'stored';
  }
  const sortIcon = (by: 'opened' | 'size') => (sessions.sort.by === by ? (sessions.sort.desc ? 'arrow-down' : 'arrow-up') : null);
  const ariaSort = (by: 'opened' | 'size') => (sessions.sort.by === by ? (sessions.sort.desc ? 'descending' : 'ascending') : 'none');
</script>

<svelte:window onpointerdown={winDown} />

{#if picked.length}
  <div class="bulk" role="toolbar" aria-label={T.selected(picked.length)} data-session-bulk>
    <span class="sc-num">{T.selected(picked.length)}</span>
    <button type="button" class="btn btn-sm" data-sc="btn-secondary" data-session-bulk-delete onclick={() => sessions.askDelete(picked)}>{T.delete}</button>
    <button type="button" class="link" data-sc="link" onclick={() => (sessions.picked = [])}>{T.clearSelection}</button>
  </div>
{/if}

{#if !sessions.all.length}
  <div class="empty" role="status" data-sessions-empty><p>{T.empty}</p></div>
{:else if !rows.length}
  <div class="empty" role="status" data-sessions-nomatch>
    <p>{T.noMatch}</p>
    <button type="button" class="link" data-sc="link" onclick={() => (sessions.filter = '')}>{T.clearFilter}</button>
  </div>
{:else}
  <div class="scroll">
    <div class="table" role="table" aria-label={T.sessions} data-sessions-table>
      <div class="tr head-row" role="row">
        <span class="th" role="columnheader"><input type="checkbox" name="sessions-all" aria-label={T.selectAll} checked={allOn} disabled={!pickable.length} onchange={(e) => pickAll(e.currentTarget.checked)} /></span>
        <span class="th" role="columnheader">{T.colName}</span>
        <span class="th" role="columnheader">{T.colDatasets}</span>
        <span class="th" role="columnheader">{T.colStep}</span>
        <span class="th" role="columnheader" aria-sort={ariaSort('opened')}>
          <button type="button" class="thb" onclick={() => sortBy('opened')}>{T.colOpened}{#if sortIcon('opened')}<Icon name={sortIcon('opened')!} size={12} />{/if}</button>
        </span>
        <span class="th num" role="columnheader" aria-sort={ariaSort('size')}>
          <button type="button" class="thb" onclick={() => sortBy('size')}>{T.colSize}{#if sortIcon('size')}<Icon name={sortIcon('size')!} size={12} />{/if}</button>
        </span>
        <span class="th" role="columnheader"><span class="sr">{T.actionsFor('')}</span></span>
      </div>
      {#each rows as rec (rec.id)}
        {@const mine = sessions.openHere(rec.id)}
        {@const other = sessions.others.has(rec.id)}
        {@const off = sessions.resumeOff(rec)}
        {@const busy = sessions.resuming === rec.id}
        {@const ld = busy ? datasets.rowLoad : null}
        {@const fail = sessions.failure?.id === rec.id ? sessions.failure : null}
        {@const cell = datasetsCell(rec, sessions.shown)}
        {@const size = sessions.sizeOf(rec)}
        {@const ren = sessions.renaming?.id === rec.id && sessions.renaming.at === 'table' ? sessions.renaming : null}
        <div class="tr row" class:menu-open={sessions.menu === rec.id} role="row" tabindex="0" aria-label={rec.name} data-session-trow={rec.id} onclick={() => resume(rec)} onkeydown={(e) => rowKey(e, rec)}>
          <span class="td" role="cell">
            <input type="checkbox" name="session-pick" aria-label={T.selectName(rec.name)} checked={picked.includes(rec.id)} disabled={mine || other} title={mine ? T.openHere : other ? T.inOtherTab : undefined} onclick={(e) => e.stopPropagation()} onchange={(e) => pick(rec.id, e.currentTarget.checked)} />
          </span>
          <span class="td name" role="cell">
            {#if ren}
              <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
              <span class="ren" onclick={(e) => e.stopPropagation()}>
                <input class="field" data-sc="field" type="text" name="session-name" maxlength="80" aria-label={T.rename} aria-invalid={!!ren.error} data-session-rename={rec.id} value={ren.text} oninput={(e) => (sessions.renaming = { ...ren, text: e.currentTarget.value, error: '' })} onkeydown={renameKey} onblur={() => void sessions.commitRename()} />
                {#if ren.error}<span class="err" role="alert">{ren.error}</span>{/if}
              </span>
            {:else}
              <span class="name-line">
                <span class="name-txt" title={rec.name}>{rec.name}</span><span class="mark" aria-hidden="true"></span>
                {#if mine}<span class="tag tag-open" data-session-tag>{T.openTag}</span>{:else if other}<span class="tag tag-warn" data-session-tag><Icon name="triangle-alert" size={12} />{T.inOtherTab}</span>{/if}
              </span>
            {/if}
            {#if busy}
              <span class="sub loading sc-num" role="status"><Icon name="loader-circle" size={14} spin />{START_TEXT.loading(ld?.done ?? null, ld?.total ?? null)}</span>
            {:else if fail}
              <span class="sub err" role="alert">{fail.text}</span>
            {/if}
          </span>
          <span class="td" role="cell" title={cell.tip || undefined}><span class="ell">{cell.text}</span></span>
          <span class="td" class:muted={!rec.last_step} role="cell"><span class="ell">{stepText(rec)}</span></span>
          <span class="td sc-num" role="cell" title={whenText(rec.updated)}>{sessionDay(rec)}</span>
          <span class="td num sc-num" class:muted={!size} role="cell">{size ? gbText(size) : '—'}</span>
          <span class="td act" role="cell" data-session-menu>
            {#if fail}
              {#each fail.actions.slice(0, 1) as a (a.label)}
                <button type="button" class="btn btn-sm show" data-sc="btn-secondary" data-session-fail-act={rec.id} onclick={(e) => (e.stopPropagation(), a.run())}>{a.label}</button>
              {/each}
            {:else if !mine && !busy}
              <button type="button" class="btn btn-sm resume" data-sc="btn-secondary" data-session-act="resume" disabled={!!off} title={off || undefined} onclick={(e) => (e.stopPropagation(), resume(rec))}>{T.resume}</button>
            {/if}
            <span class="rel">
              <button type="button" class="more" data-sc="btn-icon" data-session-more={rec.id} aria-label={T.actionsFor(rec.name)} title={T.actionsFor(rec.name)} aria-haspopup="menu" aria-expanded={sessions.menu === rec.id} onclick={(e) => toggle(e, rec.id)}>
                <Icon name="ellipsis" size={16} />
              </button>
              {#if sessions.menu === rec.id}
                <div class="menu" role="menu" aria-label={T.actionsFor(rec.name)}>
                  <button type="button" role="menuitem" class="mitem" disabled={other} title={other ? T.inOtherTab : undefined} onclick={(e) => (e.stopPropagation(), void rename(rec.id))}>{T.rename}</button>
                  <button type="button" role="menuitem" class="mitem danger" disabled={other || mine} title={mine ? T.openHere : other ? T.inOtherTab : undefined} onclick={(e) => (e.stopPropagation(), sessions.askDelete([rec.id]))}>{T.delete}</button>
                </div>
              {/if}
            </span>
          </span>
        </div>
      {/each}
    </div>
    {#if sessions.outsideLine}
      <p class="outside sc-num" data-sessions-outside>{sessions.outsideLine} <button type="button" class="link" data-sc="link" onclick={show}>{T.show}</button></p>
    {/if}
  </div>
{/if}

<style>
  .bulk {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
    padding: var(--sc-s-2) var(--sc-s-5);
    background: var(--sc-accent-soft);
    border-top: 1px solid var(--sc-accent-line);
    font-size: var(--sc-fs-sm);
  }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-12) var(--sc-s-5);
    color: var(--sc-muted);
  }
  .empty p {
    margin: 0;
  }
  .scroll {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
  }
  .table {
    display: flex;
    flex-direction: column;
  }
  .tr {
    display: grid;
    grid-template-columns: 24px minmax(240px, 1fr) 200px 160px var(--sc-w-col-md) 96px 136px;
    align-items: center;
    column-gap: var(--sc-s-3);
    box-sizing: border-box;
    padding: 0 var(--sc-s-5);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .head-row {
    position: sticky;
    top: 0;
    z-index: 2;
    height: 36px;
    background: var(--sc-surface);
    border-top: 1px solid var(--sc-line-soft);
    border-bottom-color: var(--sc-line);
  }
  .th {
    min-width: 0;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    white-space: nowrap;
  }
  .th.num,
  .td.num {
    text-align: right;
    justify-content: flex-end;
  }
  .thb {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
  .row {
    min-height: 56px;
    cursor: pointer;
  }
  .row:hover,
  .row:focus-visible {
    background: var(--sc-surface-2);
  }
  .row:focus-visible {
    outline: 2px solid var(--sc-focus);
    outline-offset: -2px;
  }
  .td {
    min-width: 0;
    display: flex;
    align-items: center;
    overflow: hidden;
  }
  .ell {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .muted {
    color: var(--sc-muted);
  }
  .name {
    flex-direction: column;
    align-items: stretch;
    justify-content: center;
    gap: var(--sc-s-half);
    padding: var(--sc-s-2) 0;
  }
  .name-line {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1-5);
    min-width: 0;
  }
  .name-txt {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: var(--sc-fw-medium);
  }
  .mark {
    flex: 0 0 auto;
    width: 0;
  }
  /* the Datasets table's tags */
  .tag {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    white-space: nowrap;
  }
  .tag-open {
    height: 20px;
    padding: 0 var(--sc-s-2);
    border-radius: var(--sc-r-full);
    background: var(--sc-accent-soft);
    color: var(--sc-accent-ink);
    font-weight: var(--sc-fw-medium);
  }
  .tag-warn {
    color: var(--sc-warn-ink);
  }
  .sub {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .sub.loading {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .sub.err {
    color: var(--sc-danger);
  }
  .ren {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-half);
  }
  .ren .field {
    height: var(--sc-h-sm);
  }
  .err {
    font-size: var(--sc-fs-sm);
    color: var(--sc-danger);
  }
  .act {
    justify-content: flex-end;
    gap: var(--sc-s-1);
    overflow: visible;
  }
  .resume,
  .more {
    opacity: 0;
  }
  .row:hover .resume,
  .row:focus-within .resume,
  .row:hover .more,
  .row:focus-within .more,
  .row.menu-open .more {
    opacity: 1;
  }
  @media (hover: none) {
    .resume,
    .more {
      opacity: 1;
    }
  }
  .rel {
    position: relative;
    display: inline-flex;
  }
  .more {
    width: var(--sc-h-sm);
    height: var(--sc-h-sm);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink-2);
    cursor: pointer;
  }
  .more:hover {
    background: var(--sc-surface-2);
    color: var(--sc-ink);
  }
  .menu {
    position: absolute;
    top: calc(100% + var(--sc-s-1));
    right: 0;
    z-index: 20;
    min-width: 160px;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-1) 0;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
  }
  .mitem {
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-3);
    border: 0;
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    font-size: var(--sc-fs-md);
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }
  .mitem:hover:not(:disabled) {
    background: var(--sc-surface-2);
  }
  .mitem:disabled {
    color: var(--sc-muted);
    cursor: default;
  }
  .mitem.danger:not(:disabled) {
    color: var(--sc-danger-ink);
  }
  .outside {
    margin: 0;
    padding: var(--sc-s-3) var(--sc-s-5);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font: inherit;
    font-size: inherit;
    cursor: pointer;
  }
</style>
