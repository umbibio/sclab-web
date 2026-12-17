<!-- A first-visit hint (docs/contracts/feedback-2026-12-17-ui.md 1b): a small card anchored to its target, accent-soft
     fill, hairline border and a pointer toward the target; one line (two at most); "Got it" (secondary, small) and a
     muted "Hide all tips" link. Never dims or blocks the page: only the card takes pointer events. Placed by HintHost
     (`top`/`left` in viewport px, `side`: the card is below or above its target, `arrow`: the pointer's x in the card). -->
<script lang="ts">
  import { TIP_TEXT } from '../../state/tips.svelte';

  let {
    id,
    text,
    top = 0,
    left = 0,
    side = 'below',
    arrow = 24,
    ongot,
    onhideall,
  }: {
    id: string;
    text: string;
    top?: number;
    left?: number;
    side?: 'below' | 'above';
    arrow?: number;
    ongot: () => void;
    onhideall: () => void;
  } = $props();
</script>

<div class="hint {side}" role="note" aria-live="polite" data-tip-id={id} style="top:{top}px;left:{left}px;--arrow:{arrow}px">
  <span class="ptr" aria-hidden="true"></span>
  <p class="text">{text}</p>
  <div class="acts">
    <button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={ongot}>{TIP_TEXT.gotIt}</button>
    <button type="button" class="hideall" onclick={onhideall}>{TIP_TEXT.hideAll}</button>
  </div>
</div>

<style>
  .hint {
    position: fixed;
    z-index: 60;
    box-sizing: border-box;
    width: max-content;
    max-width: 280px;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    background: var(--sc-accent-soft);
    border: 1px solid var(--sc-accent-line);
    border-radius: var(--sc-r-md);
    color: var(--sc-ink);
    pointer-events: auto;
  }
  /* the pointer: a rotated square with the card's fill and two of its borders */
  .ptr {
    position: absolute;
    left: calc(var(--arrow) - 5px);
    width: 8px;
    height: 8px;
    background: var(--sc-accent-soft);
    border: 1px solid var(--sc-accent-line);
    transform: rotate(45deg);
  }
  .below .ptr {
    top: -5px;
    border-right: 0;
    border-bottom: 0;
  }
  .above .ptr {
    bottom: -5px;
    border-left: 0;
    border-top: 0;
  }
  .text {
    margin: 0;
    font-size: var(--sc-fs-md);
    line-height: var(--sc-lh-body);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .acts {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
  }
  .hideall {
    padding: 0;
    border: 0;
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-tight);
    color: var(--sc-muted);
    cursor: pointer;
  }
  .hideall:hover {
    color: var(--sc-ink-2);
    text-decoration: underline;
  }
</style>
