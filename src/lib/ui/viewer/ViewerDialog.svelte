<!-- A modal of the viewer (About, Code): title, Close (and Escape), the content. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon from '../Icon.svelte';
  import { VIEWER_TEXT as T } from '../../viewer/text';

  let { title, id, onclose, children, width = 560 }: { title: string; id: string; onclose: () => void; children: Snippet; width?: number } = $props();

  function key(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onclose();
    }
  }
</script>

<svelte:window onkeydown={key} />

<div class="scrim">
  <div class="dlg" role="dialog" aria-modal="true" aria-labelledby={id} tabindex="-1" style="width:{width}px">
    <div class="head">
      <h2 {id}>{title}</h2>
      <button type="button" data-sc="btn-icon" class="icon-btn" aria-label={T.close} title={T.close} onclick={onclose}>
        <Icon name="x" size={16} />
      </button>
    </div>
    <div class="body">{@render children()}</div>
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
