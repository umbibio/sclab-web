<!-- "Keyboard shortcuts" (state/shortcuts.svelte.ts, HANDOFF "Keyboard shortcuts list"): 680 px, "Filter shortcuts"
     (actions and keys; "No shortcuts match"), the groups in two columns, the footer line. Opened by "?" outside fields,
     the Ctrl K catalog's item and the rail's keyboard icon; Esc, the close button or a click on the scrim close it. -->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { shortcutsDialog } from '../../state/shortcuts.svelte';
  import { isHelpKey, isMac } from '../../util/keys';
  import { filterShortcuts, SHORTCUTS_TEXT as T } from '../../util/shortcuts';
  import Icon from '../Icon.svelte';
  import ShortcutsList from './ShortcutsList.svelte';

  const mac = isMac();
  const groups = $derived(filterShortcuts(shortcutsDialog.query, mac));

  let input = $state<HTMLInputElement | null>(null);
  // the filter takes focus; closing gives it back to where it was
  $effect(() => {
    if (!shortcutsDialog.open) return;
    const back = untrack(() => document.activeElement as HTMLElement | null);
    void tick().then(() => untrack(() => input)?.focus());
    return () => back?.focus?.();
  });

  function winKey(e: KeyboardEvent) {
    if (shortcutsDialog.open && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      shortcutsDialog.close();
      return;
    }
    if (!shortcutsDialog.open && isHelpKey(e)) {
      e.preventDefault();
      shortcutsDialog.show();
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

{#if shortcutsDialog.open}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (Esc closes it) -->
  <div class="scrim" onclick={(e) => e.target === e.currentTarget && shortcutsDialog.close()}>
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-keys-dlg-title" tabindex="-1" data-shortcuts-dialog>
      <div class="head">
        <h2 id="sc-keys-dlg-title">{T.title}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label={T.close} title="{T.close} · Esc" onclick={() => shortcutsDialog.close()}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <div class="filter">
        <input
          bind:this={input}
          bind:value={shortcutsDialog.query}
          class="field"
          data-sc="field"
          type="search"
          name="shortcuts-filter"
          placeholder={T.filter}
          aria-label={T.filter}
          autocomplete="off"
        />
      </div>
      <div class="body">
        {#if groups.length}
          <ShortcutsList {groups} {mac} />
        {:else}
          <p class="none" role="status">{T.none}</p>
        {/if}
      </div>
      <p class="foot">{T.foot}</p>
    </div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 70;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 64px;
    box-sizing: border-box;
    background: var(--sc-scrim);
    cursor: default;
    text-align: left;
    white-space: normal;
  }
  .dlg {
    width: 680px;
    max-width: calc(100% - 32px);
    max-height: calc(100vh - 128px);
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
  .head {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  h2 {
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .filter {
    padding: var(--sc-s-3) var(--sc-s-4) 0;
  }
  .filter input {
    width: 100%;
    box-sizing: border-box;
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-3) var(--sc-s-4) 0;
  }
  .none {
    margin: 0 0 var(--sc-s-4);
    color: var(--sc-muted);
  }
  .foot {
    margin: 0;
    padding: var(--sc-s-3) var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
</style>
