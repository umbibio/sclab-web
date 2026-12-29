<!-- The start page's "Recent sessions" (docs/contracts/sessions.md; spec §4): the card between Selected data and Stored
     datasets, most recently used first, up to 5. Two lines a row: the name (the marker slot after it, empty in phase 1),
     Resume and ⋯ (Rename · Delete…) on the right; muted "8,057 × 18,210 · UMAP · Dec 28" and an amber tag when the front
     dataset has one. The whole row resumes. Resuming: line 2 "Loading · 40 of 120 MB", no Resume. A failure: line 2 its
     text (danger), its actions in Resume's place. Bands at the top: the folder's, then the storage hint. Footer "All 12
     sessions →" or "Sessions →": Datasets › Sessions. No sessions: no card. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { sessions } from '../../state/sessions.svelte';
  import { ui } from '../../state/ui.svelte';
  import { dataText, recentList, SESSION_TEXT as T, stepText, sessionDay, type SessionRecord } from '../../sessions';
  import { START_TEXT } from '../../startPage';
  import { whenText } from '../../storage/records';
  import Icon from '../Icon.svelte';
  import PlaceBand from '../datasets/PlaceBand.svelte';
  import StorageBand from './StorageBand.svelte';

  const list = $derived(recentList(sessions.all));
  /** records this app can't use (a newer app's, unreadable): their rows after the others, within the 5 */
  const bad = $derived(sessions.bad.slice(0, Math.max(0, 5 - list.rows.length)));

  function resume(rec: SessionRecord) {
    if (sessions.resumeOff(rec) || sessions.renaming?.id === rec.id) return;
    void sessions.resume(rec.id);
  }

  function toggle(e: MouseEvent, id: string) {
    e.stopPropagation();
    sessions.menu = sessions.menu === id ? null : id;
  }

  async function rename(id: string) {
    sessions.startRename(id, 'start');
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

  function winDown(e: PointerEvent) {
    if (sessions.menu && !(e.target as Element | null)?.closest?.('[data-session-menu]')) sessions.menu = null;
  }
  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && sessions.menu) {
      e.preventDefault();
      sessions.menu = null;
    }
  }
</script>

<svelte:window onpointerdown={winDown} onkeydown={winKey} />

{#if list.rows.length || bad.length}
  <section class="card" aria-label={T.recent} data-recent-sessions>
    <h2 class="panel-title">{T.recent}</h2>
    <PlaceBand />
    <StorageBand />
    <ul>
      {#each list.rows as rec (rec.id)}
        {@const off = sessions.resumeOff(rec)}
        {@const loading = sessions.resuming === rec.id ? datasets.rowLoad : null}
        {@const busy = sessions.resuming === rec.id}
        {@const fail = sessions.failure?.id === rec.id ? sessions.failure : null}
        {@const data = dataText(rec, sessions.shown)}
        {@const tag = sessions.tagFor(rec)}
        {@const other = sessions.others.has(rec.id)}
        {@const ren = sessions.renaming?.id === rec.id && sessions.renaming.at === 'start' ? sessions.renaming : null}
        <!-- the whole row resumes; keyboard users have its button -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
        <li class="row" class:off={!!off} class:menu-open={sessions.menu === rec.id} data-session-row={rec.id} aria-busy={busy} onclick={() => resume(rec)}>
          <div class="l1">
            {#if ren}
              <span class="ren">
                <input
                  class="field"
                  data-sc="field"
                  type="text"
                  name="session-name"
                  maxlength="80"
                  aria-label={T.rename}
                  aria-invalid={!!ren.error}
                  data-session-rename={rec.id}
                  value={ren.text}
                  oninput={(e) => (sessions.renaming = { ...ren, text: e.currentTarget.value, error: '' })}
                  onkeydown={renameKey}
                  onblur={() => void sessions.commitRename()}
                  onclick={(e) => e.stopPropagation()}
                />
                {#if ren.error}<span class="ren-err" role="alert">{ren.error}</span>{/if}
              </span>
            {:else}
              <span class="name" title={rec.name}><span class="ell">{rec.name}</span><span class="mark" aria-hidden="true"></span></span>
            {/if}
            {#if !busy}
              <span class="acts" data-session-menu>
                <!-- ⋯ before Resume: Resume ends at the card's inner edge, with or without hover -->
                <span class="rel">
                  <button type="button" class="more" data-sc="btn-icon" data-session-more={rec.id} aria-label={T.actionsFor(rec.name)} title={T.actionsFor(rec.name)} aria-haspopup="menu" aria-expanded={sessions.menu === rec.id} onclick={(e) => toggle(e, rec.id)}>
                    <Icon name="ellipsis" size={16} />
                  </button>
                  {#if sessions.menu === rec.id}
                    <div class="menu" role="menu" aria-label={T.actionsFor(rec.name)}>
                      <button type="button" role="menuitem" class="mitem" disabled={other} title={other ? T.inOtherTab : undefined} onclick={(e) => (e.stopPropagation(), void rename(rec.id))}>{T.rename}</button>
                      <button type="button" role="menuitem" class="mitem danger" disabled={other || sessions.openHere(rec.id)} title={other ? T.inOtherTab : undefined} onclick={(e) => (e.stopPropagation(), sessions.askDelete([rec.id]))}>{T.delete}</button>
                    </div>
                  {/if}
                </span>
                {#if fail}
                  {#each fail.actions as a, i (a.label)}
                    <button type="button" class="btn btn-sm" data-sc={a.kind === 'primary' ? 'btn-primary' : 'btn-secondary'} data-session-fail-act={i === 0 ? rec.id : undefined} onclick={(e) => (e.stopPropagation(), a.run())}>{a.label}</button>
                  {/each}
                {:else}
                  <button type="button" class="btn btn-sm" data-sc="btn-secondary" data-session-act="resume" disabled={!!off} title={off || undefined} onclick={(e) => (e.stopPropagation(), resume(rec))}>{T.resume}</button>
                {/if}
              </span>
            {/if}
          </div>
          {#if busy}
            <span class="l2 loading sc-num" role="status" data-session-loading><Icon name="loader-circle" size={14} spin />{START_TEXT.loading(loading?.done ?? null, loading?.total ?? null)}</span>
          {:else if fail}
            <span class="l2 err" role="alert" data-session-error>{fail.text}</span>
          {:else}
            <span class="l2 facts" data-session-facts>
              <span class="ell"><span class="sc-num" title={data.tip || undefined}>{data.text}</span>{' · '}<span>{stepText(rec)}</span>{' · '}<span class="sc-num" title={whenText(rec.updated)}>{sessionDay(rec)}</span></span>
              {#if tag}<span class="tag" data-session-tag><Icon name="triangle-alert" size={12} />{tag}</span>{/if}
            </span>
          {/if}
        </li>
      {/each}
      {#each bad as b (b.id)}
        {@const f = sessions.badFailure(b)}
        <li class="row off" data-session-row={b.id} data-session-bad={b.why}>
          <div class="l1">
            <span class="name" title={b.name || T.unnamed}><span class="ell">{b.name || T.unnamed}</span><span class="mark" aria-hidden="true"></span></span>
            <span class="acts">
              {#each f.actions as a (a.label)}
                <button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={a.run}>{a.label}</button>
              {/each}
            </span>
          </div>
          <span class="l2 err" role="alert">{f.text}</span>
        </li>
      {/each}
    </ul>
    <button type="button" class="all" data-sc="link" data-session-all onclick={() => sessions.openPage()}>{list.footer}</button>
  </section>
{/if}

<style>
  .card {
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .row {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-half);
    padding: var(--sc-s-2) 0;
    border-top: 1px solid var(--sc-line-soft);
    cursor: pointer;
  }
  .row:first-child {
    border-top: 0;
  }
  .row.off {
    cursor: default;
  }
  .l1 {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sc-s-3);
    min-width: 0;
  }
  .name {
    display: flex;
    align-items: center;
    min-width: 0;
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
  }
  .ell {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* the marker slot: empty and zero-width in phase 1 (synced / this device only later) */
  .mark {
    flex: 0 0 auto;
    width: 0;
  }
  .ren {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-half);
  }
  .ren .field {
    height: var(--sc-h-sm);
    font-size: var(--sc-fs-md);
  }
  .ren-err {
    font-size: var(--sc-fs-sm);
    color: var(--sc-danger);
  }
  .acts {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .rel {
    position: relative;
    display: inline-flex;
  }
  .more {
    width: 28px;
    height: 28px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink-2);
    cursor: pointer;
    opacity: 0;
  }
  .row:hover .more,
  .row:focus-within .more,
  .row.menu-open .more {
    opacity: 1;
  }
  @media (hover: none) {
    .more {
      opacity: 1;
    }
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
    min-width: 140px;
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
  .l2 {
    min-width: 0;
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    color: var(--sc-muted);
  }
  /* the tag ends line 2; the facts cut first */
  .l2.facts {
    display: flex;
    align-items: center;
  }
  .l2.loading {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .l2.err {
    color: var(--sc-danger);
  }
  .tag {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    flex: 0 0 auto;
    margin-left: var(--sc-s-2);
    color: var(--sc-warn-ink);
    white-space: nowrap;
  }
  .all {
    align-self: flex-start;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    cursor: pointer;
  }
</style>
