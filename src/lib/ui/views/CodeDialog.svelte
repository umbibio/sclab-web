<!-- Code of a pinned view (LayoutB.dc.html "Code" dialog): the Python in a monospace block, Copy (its label reads "Copied"
     for a moment) and Download (.py). Modal: focus goes into it, Tab stays inside, Escape or the close button closes it
     and focus returns to the button that opened it. Rendered at the end of <body> and marked data-popover, so it
     neither sits under the floating inspector nor closes it; Escape is taken in the window capture phase, so it doesn't
     also close the inspector. -->
<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { saveText } from '../../download';
  import { fileSafe } from '../../plot/exportFigure';
  import Icon from '../Icon.svelte';

  let { name, code, opener = null, onclose }: { name: string; code: string; opener?: HTMLElement | null; onclose: () => void } = $props();

  const COPIED_MS = 1600;

  let dlg: HTMLDivElement;
  let copied = $state(false);
  let msg = $state('');
  let copiedT: ReturnType<typeof setTimeout> | undefined;
  const heading = $derived(`Code · ${name}`);

  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  onMount(() => dlg?.focus());
  onDestroy(() => {
    clearTimeout(copiedT);
    // the opener may be gone (the card was rebuilt): then focus stays where the browser puts it
    if (opener?.isConnected) opener.focus();
  });

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      msg = "Can't copy · clipboard blocked";
      return;
    }
    msg = '';
    copied = true;
    clearTimeout(copiedT);
    copiedT = setTimeout(() => (copied = false), COPIED_MS);
  }

  function download() {
    const file = `${fileSafe(name).toLowerCase()}.py`;
    saveText(file, code, 'text/x-python');
    msg = `Download started · ${file}`;
  }

  const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  // capture phase on window: runs before the floating inspector's Escape, and stops it there
  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onclose();
    } else if (e.key === 'Tab' && dlg) {
      const items = [...dlg.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (!items.length) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const at = document.activeElement;
      if (!dlg.contains(at) || at === dlg) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && at === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && at === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

<div class="scrim" data-popover use:portal>
  <div bind:this={dlg} class="dlg" role="dialog" aria-modal="true" aria-label={heading} tabindex="-1">
    <div class="head">
      <h2>{heading}</h2>
      <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={onclose}>
        <Icon name="x" size={16} />
      </button>
    </div>
    <div class="body">
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <pre aria-label="Python code" tabindex="0">{code}</pre>
    </div>
    <div class="foot">
      {#if msg}<span class="msg" role="status">{msg}</span>{/if}
      <button type="button" class="btn" data-sc="btn-secondary" onclick={copy}>{copied ? 'Copied' : 'Copy'}</button>
      <button type="button" class="btn" data-sc="btn-secondary" onclick={download}>Download</button>
    </div>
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
    padding-top: 96px;
    box-sizing: border-box;
    background: var(--sc-scrim);
    cursor: default;
    text-align: left;
    white-space: normal;
  }
  .dlg {
    width: 600px;
    max-width: calc(100% - 32px);
    max-height: calc(100% - 144px);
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
    flex: 0 0 auto;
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
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    font-size: var(--sc-fs-md);
  }
  pre {
    margin: 0;
    box-sizing: border-box;
    max-height: 320px;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-3);
    background: var(--sc-surface-2);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    line-height: 1.5;
    color: var(--sc-ink);
    white-space: pre;
    tab-size: 4;
  }
  .foot {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
  }
  .msg {
    flex: 1 1 auto;
    min-width: 0;
    color: var(--sc-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
