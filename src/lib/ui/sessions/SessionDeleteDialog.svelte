<!-- Delete a session (spec §4 Delete, §9 bulk): "Delete pbmc-12k?" / "Delete 3 sessions?", the line, the checkbox
     "Delete its stored copies too · 2 datasets · 2.9 GB" (off by default: DELETE_COPIES_DEFAULT; none to delete: no
     checkbox), a muted note per copy another session holds, an amber line per dataset with unsaved changes while the
     checkbox is on. Cancel focused; Esc cancels. After Delete, focus goes to the next Resume, else the footer link. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { sessions } from '../../state/sessions.svelte';
  import { SESSION_TEXT as T } from '../../sessions';
  import Icon from '../Icon.svelte';

  const v = $derived(sessions.deleteView);
  let cancel = $state<HTMLButtonElement | null>(null);
  /** what had focus when it opened (the bulk bar's Delete…; a row menu's item, gone by then) */
  let opener: HTMLElement | null = null;
  $effect(() => {
    if (!v) return;
    const a = document.activeElement;
    opener = a instanceof HTMLElement && a !== document.body ? a : null;
    cancel?.focus();
  });

  /** Cancel, ×, Esc: focus back on what opened it (the bulk bar's Delete…, else the row's ⋯) */
  async function close() {
    const ids = sessions.deleting?.ids ?? [];
    sessions.deleting = null;
    await tick();
    const back =
      (opener?.isConnected ? opener : null) ??
      (ids.length === 1 ? document.querySelector<HTMLElement>(`[data-session-more="${CSS.escape(ids[0])}"]`) : document.querySelector<HTMLElement>('[data-session-bulk-delete]'));
    opener = null;
    back?.focus();
  }

  /** After Delete: the next Resume, else All sessions, else (the last one gone) the toast's Undo, else the start
   *  page's first action */
  async function del() {
    await sessions.doDelete();
    await tick();
    const next =
      document.querySelector<HTMLElement>('[data-session-act="resume"]:not([disabled])') ??
      document.querySelector<HTMLElement>('[data-session-all]') ??
      [...document.querySelectorAll<HTMLElement>('[aria-label="Notifications"] .toast .act')].pop() ??
      document.querySelector<HTMLElement>('[data-start-main] [role="tab"][aria-selected="true"]') ??
      document.querySelector<HTMLElement>('[data-start-main] button:not([disabled])');
    next?.focus();
  }

  function key(e: KeyboardEvent) {
    if (e.key !== 'Escape' || !sessions.deleting) return;
    e.preventDefault();
    e.stopPropagation();
    void close();
  }
</script>

<svelte:window onkeydowncapture={key} />

{#if v && sessions.deleting}
  {@const d = sessions.deleting}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-session-delete" tabindex="-1" data-session-delete>
      <div class="dhead">
        <h2 id="sc-session-delete">{v.title}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={close}><Icon name="x" size={16} /></button>
      </div>
      <p class="dbody">{v.line}</p>
      {#if v.box}
        <label class="opt">
          <input type="checkbox" name="session-delete-copies" data-session-delete-copies checked={d.copies} onchange={(e) => (sessions.deleting = { ...d, copies: e.currentTarget.checked })} />
          <span class="sc-num">{v.box}</span>
        </label>
      {/if}
      {#each v.notes as n (n)}<p class="note" data-session-delete-note>{n}</p>{/each}
      {#each v.warn as w (w)}<p class="note warn" data-session-delete-warn>{w}</p>{/each}
      <div class="dfoot">
        <button type="button" class="btn" data-sc="btn-secondary" bind:this={cancel} onclick={close}>{T.cancel}</button>
        <button type="button" class="btn" data-sc="btn-danger" data-session-delete-go onclick={() => void del()}>{T.deleteBtn}</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: calc(var(--sc-s-12) * 2);
    box-sizing: border-box;
    background: var(--sc-scrim);
  }
  .dlg {
    width: 440px;
    max-width: calc(100% - 32px);
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    outline: none;
    color: var(--sc-ink);
  }
  .dhead {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .dhead h2 {
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
    overflow-wrap: anywhere;
  }
  .dbody {
    margin: 0;
    padding: var(--sc-s-4) var(--sc-s-4) 0;
  }
  .opt {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4) 0;
  }
  .note {
    margin: 0;
    padding: var(--sc-s-1) var(--sc-s-4) 0 calc(var(--sc-s-4) + var(--sc-s-6));
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .note.warn {
    color: var(--sc-warn-ink);
  }
  .dfoot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
  }
</style>
