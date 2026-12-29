<!-- The top bar's save state (spec §8): a button, an icon and a text (narrow: the icon alone, the text its tooltip).
     Saved "Session saved 2 min ago" (check), a write over 2 s "Saving session…" (spinner), storage low "Session saved
     2 min ago · 1.8 GB left" and not saved "Session not saved" (amber warning). Its popover (240 px): the name with
     Rename, "Saved Dec 29, 14:02 · in this browser", steps waiting for replay, a failed save's reason and action, the
     storage line with Manage storage, All sessions →. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { clock } from '../../state/clock.svelte';
  import { sessions } from '../../state/sessions.svelte';
  import { ui } from '../../state/ui.svelte';
  import { SESSION_TEXT as T } from '../../sessions';
  import Icon from '../Icon.svelte';

  const st = $derived(sessions.saveState);
  const text = $derived(sessions.saveLine(clock.now));
  const pop = $derived(sessions.popover ? sessions.pop : null);
  const err = $derived(sessions.saveError);
  const ren = $derived(sessions.renaming?.at === 'pop' ? sessions.renaming : null);

  async function rename() {
    const a = sessions.active;
    if (!a) return;
    sessions.startRename(a.id, 'pop');
    await tick();
    const f = document.querySelector<HTMLInputElement>('[data-session-pop-rename]');
    f?.focus();
    f?.select();
  }
  /** Enter saves, Esc cancels; focus back on the pencil */
  async function renameKey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault();
    if (e.key === 'Enter') await sessions.commitRename();
    else sessions.renaming = null;
    if (sessions.renaming) return;
    await tick();
    document.querySelector<HTMLElement>('[data-save-rename]')?.focus();
  }
  function winDown(e: PointerEvent) {
    if (sessions.popover && !(e.target as Element | null)?.closest?.('[data-save-state]')) sessions.popover = false;
  }
  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && sessions.popover && !ren) {
      e.preventDefault();
      sessions.popover = false;
      document.querySelector<HTMLElement>('[data-save-btn]')?.focus();
    }
  }
</script>

<svelte:window onpointerdown={winDown} onkeydown={winKey} />

<span class="wrap" data-save-state={st}>
  <button type="button" class="saved" data-save-btn title={ui.narrow ? text : undefined} aria-haspopup="dialog" aria-expanded={sessions.popover} onclick={() => (sessions.popover = !sessions.popover)}>
    {#if st === 'saving'}
      <Icon name="loader-circle" size={16} spin />
    {:else if st === 'saved'}
      <Icon name="check" size={16} style="color:var(--sc-top-ok)" />
    {:else}
      <Icon name="triangle-alert" size={16} style="color:var(--sc-top-warn)" />
    {/if}
    {#if !ui.narrow}<span class="saved-text sc-num">{text}</span>{/if}
  </button>
  {#if pop}
    <div class="pop" role="dialog" aria-label={pop.name} data-save-pop>
      <div class="r1">
        {#if ren}
          <span class="ren">
            <input class="field" data-sc="field" type="text" name="session-name" maxlength="80" aria-label={T.rename} aria-invalid={!!ren.error} data-session-pop-rename value={ren.text} oninput={(e) => (sessions.renaming = { ...ren, text: e.currentTarget.value, error: '' })} onkeydown={renameKey} onblur={() => void sessions.commitRename()} />
            {#if ren.error}<span class="err" role="alert">{ren.error}</span>{/if}
          </span>
        {:else}
          <span class="name" title={pop.name}>{pop.name}</span><span class="mark" aria-hidden="true"></span>
          <button type="button" class="icon-btn" data-sc="btn-icon" data-save-rename aria-label={T.rename} title={T.rename} onclick={() => void rename()}><Icon name="pen" size={14} /></button>
        {/if}
      </div>
      <p class="line sc-num">{pop.saved}</p>
      {#if pop.pending}<p class="line sc-num" data-save-pending>{pop.pending}</p>{/if}
      {#if err}
        <p class="line warn" role="alert" data-save-error>{err.text}</p>
        <button type="button" class="btn btn-sm act" data-sc="btn-secondary" onclick={() => err.action.run()}>{err.action.label}</button>
      {/if}
      {#if pop.storage}
        <p class="line sc-num" class:warn={pop.low} data-save-storage>{pop.storage}</p>
        {#if err?.action.label !== T.manage}<button type="button" class="link" data-sc="link" onclick={() => sessions.manage()}>{T.manage}</button>{/if}
      {/if}
      <div class="foot">
        <button type="button" class="link" data-sc="link" data-save-all onclick={() => sessions.openPage()}>{T.allSessions}</button>
      </div>
    </div>
  {/if}
</span>

<style>
  .wrap {
    position: relative;
    flex: 0 1 auto;
    min-width: 16px;
    display: flex;
  }
  .saved {
    min-width: 16px;
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    padding: 0 var(--sc-s-1);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    font: inherit;
    font-size: var(--sc-fs-sm);
    color: var(--sc-top-ink-2);
    white-space: nowrap;
    overflow: hidden;
    cursor: pointer;
  }
  .saved:hover {
    background: var(--sc-top-surface);
  }
  .saved-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .pop {
    position: absolute;
    top: calc(100% + var(--sc-s-1));
    right: 0;
    z-index: 40;
    width: 240px;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sc-s-1);
    padding: var(--sc-s-3);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
    color: var(--sc-ink);
    font-size: var(--sc-fs-sm);
  }
  .r1 {
    align-self: stretch;
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    min-width: 0;
  }
  .name {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
  }
  .mark {
    flex: 0 0 auto;
    width: 0;
  }
  .icon-btn {
    flex: 0 0 auto;
    margin-left: auto;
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
  }
  .err {
    color: var(--sc-danger);
  }
  .line {
    margin: 0;
    color: var(--sc-muted);
  }
  .line.warn {
    color: var(--sc-warn-ink);
  }
  .act {
    margin-bottom: var(--sc-s-1);
  }
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font: inherit;
    cursor: pointer;
  }
  .foot {
    align-self: stretch;
    padding-top: var(--sc-s-2);
    margin-top: var(--sc-s-1);
    border-top: 1px solid var(--sc-line-soft);
  }
</style>
