<!-- Messages bell (TopBar.dc.html, HANDOFF "Messages: toasts and the bell"): a 32 px top-bar button with the unread count
     (badge: red with an unread error, amber with an unread warning, else ink) and a 360 px panel under it, right-aligned:
     "Messages" + Clear, the session's messages newest first (icon, text, "2 min ago", action link), "No messages" when
     empty, "Open log" (History & tables, Log tab). Opening marks all read. Escape or a click outside closes it.
     The panel is a light popover (plain tokens, not top-*), so it reads the same on a dark bar. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { fmtAgo, nb } from '../../nb';
  import { toasts } from '../../state/toasts.svelte';
  import { ui } from '../../state/ui.svelte';
  import Icon from '../Icon.svelte';
  import { TOAST_ICON } from './toastIcons';

  let wrap = $state<HTMLSpanElement>();
  let bell = $state<HTMLButtonElement>();
  let panel = $state<HTMLDivElement>();

  const open = $derived(toasts.panel);
  const unread = $derived(toasts.unread);
  const kind = $derived(toasts.unreadKind);
  const rows = $derived(toasts.list);

  // relative times move on while the panel is open
  let now = $state(Date.now());
  $effect(() => {
    if (!open) return;
    now = Date.now();
    const t = setInterval(() => (now = Date.now()), 15000);
    return () => clearInterval(t);
  });

  async function toggle() {
    const next = !open;
    toasts.setPanel(next);
    if (next) {
      await tick();
      panel?.focus();
    }
  }

  function close(focusBell = false) {
    toasts.setPanel(false);
    if (focusBell) bell?.focus();
  }

  async function clear() {
    toasts.clear();
    await tick();
    panel?.focus();
  }

  function openLog() {
    close();
    ui.openLog();
  }

  function onDown(e: PointerEvent) {
    if (open && !wrap?.contains(e.target as Node | null)) close();
  }
  // Escape is taken here before the page's own handlers (peek, selection) see it
  function onKey(e: KeyboardEvent) {
    if (!open || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    close(true);
  }
  // Tab out of the panel closes it
  function onFocusOut(e: FocusEvent) {
    const to = e.relatedTarget as Node | null;
    if (open && to && !wrap?.contains(to)) close();
  }

  $effect(() => {
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  });
</script>

<svelte:document onpointerdown={onDown} />

<span class="wrap" bind:this={wrap} data-msg onfocusout={onFocusOut}>
  <button
    type="button"
    data-sc="top-btn"
    class="bell"
    class:open
    bind:this={bell}
    aria-haspopup="dialog"
    aria-expanded={open}
    aria-label="Messages{unread ? `, ${unread} unread` : ''}"
    title="Messages"
    onclick={toggle}
  >
    <Icon name="bell" size={16} />
    {#if unread}
      <span class="badge {kind}" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>
    {/if}
  </button>
  {#if open}
    <div class="panel" role="dialog" aria-label="Messages" tabindex="-1" bind:this={panel}>
      <div class="head">
        <strong>Messages</strong>
        <button type="button" data-sc="btn-ghost" class="clear" disabled={!rows.length} onclick={clear}>Clear</button>
      </div>
      {#if !rows.length}
        <p class="empty">No messages</p>
      {:else}
        <ul aria-label="Recent messages">
          {#each rows as m (m.id)}
            {@const [icon, color] = TOAST_ICON[m.kind]}
            <li>
              <Icon name={icon} size={16} style="flex:0 0 auto;margin-top:2px;color:{color}" />
              <span class="body">
                <span class="text">{nb(m.text)}</span>
                <span class="meta">
                  <span class="sc-num">{fmtAgo(now - m.at)}</span>
                  {#if m.act}
                    <button type="button" data-sc="link" class="act" onclick={() => toasts.act(m.id)}>{m.act.label}</button>
                  {/if}
                </span>
              </span>
            </li>
          {/each}
        </ul>
      {/if}
      <div class="foot">
        <button type="button" data-sc="link" class="act" onclick={openLog}>Open log</button>
      </div>
    </div>
  {/if}
</span>

<style>
  .wrap {
    position: relative;
    flex: 0 0 auto;
    display: flex;
  }
  .bell {
    position: relative;
    flex: 0 0 auto;
    box-sizing: border-box;
    width: var(--sc-h-md);
    height: var(--sc-h-md);
    padding: 0;
    border: 1px solid var(--sc-top-line);
    border-radius: var(--sc-r-md);
    background: transparent;
    color: var(--sc-top-ink-2);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .bell.open {
    background: var(--sc-top-surface);
  }
  .badge {
    position: absolute;
    top: -6px;
    right: -6px;
    min-width: 16px;
    height: 16px;
    padding: 0 3px;
    box-sizing: border-box;
    border-radius: var(--sc-r-sm);
    background: var(--sc-top-badge);
    color: var(--sc-top-on-badge);
    font-size: 11px;
    font-weight: var(--sc-fw-semibold);
    line-height: 16px;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  .badge.error {
    background: var(--sc-danger);
    color: var(--sc-on-accent);
  }
  .badge.warning {
    background: var(--sc-warn);
    color: var(--sc-on-accent);
  }
  .panel {
    position: absolute;
    z-index: 30;
    top: calc(100% + var(--sc-s-2));
    right: 0;
    width: 360px;
    max-height: min(480px, calc(100vh - 80px));
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    overflow: hidden;
    white-space: normal;
    text-align: left;
    color: var(--sc-ink);
    font-size: var(--sc-fs-md);
    line-height: 20px;
  }
  .panel:focus {
    outline: none;
  }
  .head {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-1) var(--sc-s-1) var(--sc-s-1) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .head strong {
    flex: 1 1 auto;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
  }
  .clear {
    flex: 0 0 auto;
    box-sizing: border-box;
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-2);
    border: 1px solid transparent;
    border-radius: var(--sc-r-md);
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
    cursor: pointer;
  }
  .clear:disabled {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .empty {
    margin: 0;
    padding: var(--sc-s-4);
    color: var(--sc-muted);
  }
  ul {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    margin: 0;
    padding: var(--sc-s-1) 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-4);
  }
  .body {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .text {
    overflow-wrap: anywhere;
  }
  .meta {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-muted);
  }
  .act {
    flex: 0 0 auto;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font-family: inherit;
    font-size: inherit;
    font-weight: var(--sc-fw-medium);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .foot {
    flex: 0 0 auto;
    display: flex;
    justify-content: flex-end;
    padding: var(--sc-s-2) var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
    font-size: var(--sc-fs-sm);
  }
</style>
