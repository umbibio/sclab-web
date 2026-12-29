<!-- A modal of the viewer (About, Code, Close this analysis?, Open this dataset?): title, Close (and Escape), the
     content. Focus (SPEC §3.9): on open it moves to the first control of the content (else Close), Tab stays inside,
     and on close it goes back to the control that had it (the button that opened the dialog). -->
<script lang="ts">
  import { onMount, type Snippet } from 'svelte';
  import Icon from '../Icon.svelte';
  import { VIEWER_TEXT as T } from '../../viewer/text';

  let { title, id, onclose, children, width = 560 }: { title: string; id: string; onclose: () => void; children: Snippet; width?: number } = $props();

  let dlg: HTMLDivElement | undefined = $state();
  let body: HTMLDivElement | undefined = $state();
  const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
  const controls = (el: HTMLElement | undefined) => [...(el?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((c) => !(c as HTMLButtonElement).disabled);

  onMount(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (controls(body)[0] ?? controls(dlg)[0] ?? dlg)?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  });

  function key(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onclose();
      return;
    }
    if (e.key !== 'Tab' || !dlg) return;
    // Tab stays inside
    const all = controls(dlg);
    if (!all.length) return;
    const [first, last] = [all[0], all[all.length - 1]];
    const at = document.activeElement;
    if (e.shiftKey && (at === first || !dlg.contains(at))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (at === last || !dlg.contains(at))) {
      e.preventDefault();
      first.focus();
    }
  }
</script>

<svelte:window onkeydown={key} />

<div class="scrim">
  <div class="dlg" role="dialog" aria-modal="true" aria-labelledby={id} tabindex="-1" style="width:{width}px" bind:this={dlg}>
    <div class="head">
      <h2 {id}>{title}</h2>
      <button type="button" data-sc="btn-icon" class="icon-btn" aria-label={T.close} title={T.close} onclick={onclose}>
        <Icon name="x" size={16} />
      </button>
    </div>
    <div class="body" bind:this={body}>{@render children()}</div>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 72px;
    box-sizing: border-box;
    background: var(--sc-scrim);
  }
  .dlg {
    max-width: calc(100% - 32px);
    max-height: calc(100% - 120px);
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
    padding: var(--sc-s-4) var(--sc-s-4) var(--sc-s-2);
  }
  h2 {
    flex: 1 1 auto;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
  }
  .body {
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: 0 var(--sc-s-4) var(--sc-s-4);
  }
</style>
