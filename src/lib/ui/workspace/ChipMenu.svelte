<!-- Chip context menu (right-click, the ContextMenu key or Shift+F10 on a workflow chip): Remove from workflow, for a
     slot that has not run. Fixed to the viewport at the pointer or under the chip: the chip strip clips overflow.
     Escape, a pointer outside, scrolling or resizing closes it; focus goes back to the chip. -->
<script lang="ts">
  import { steps } from '../../state/steps.svelte';
  import { workflows } from '../../state/workflows.svelte';

  let { key, x, y, onclose }: { key: string; x: number; y: number; onclose: (refocus: boolean) => void } = $props();

  let menu: HTMLDivElement;
  const opened = performance.now();
  const can = $derived(steps.canRemove(key));
  const why = $derived(steps.hasRun(key) ? 'Ran · stays in the workflow' : steps.busy ? 'A step is running' : '');

  // keep the menu inside the viewport (measured after it renders)
  let left = $state(0);
  let top = $state(0);
  $effect(() => {
    const r = menu.getBoundingClientRect();
    left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8));
    top = y + r.height + 8 > window.innerHeight ? Math.max(8, y - r.height) : y;
    menu.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  });

  function remove() {
    if (!can) return;
    onclose(true);
    void workflows.removeSlot(key);
  }

  function docDown(e: PointerEvent) {
    if (!menu.contains(e.target as Node)) onclose(false);
  }
  // capture phase on window: runs before the floating inspector's Escape, and stops it there
  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      onclose(true);
    }
  }
  // a right-click may scroll a partly hidden chip into view first (smoothly): only later scrolls close the menu
  function winScroll() {
    if (performance.now() - opened > 400) onclose(false);
  }
</script>

<svelte:document onpointerdown={docDown} />
<svelte:window onkeydowncapture={winKey} onscrollcapture={winScroll} onresize={() => onclose(false)} />

<!-- focusin stops here: the strip would scroll the chip's li into view again -->
<div bind:this={menu} class="menu" role="menu" tabindex="-1" onfocusin={(e) => e.stopPropagation()} aria-label="{steps.label(key)} actions" style:left="{left}px" style:top="{top}px">
  <button type="button" data-sc="row" role="menuitem" class="item" aria-disabled={!can} title={can ? undefined : why || undefined} onclick={remove}>
    Remove from workflow
  </button>
</div>

<style>
  .menu {
    position: fixed;
    z-index: 40;
    min-width: 200px;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-1);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    cursor: default;
  }
  .item {
    display: flex;
    align-items: center;
    width: 100%;
    min-height: var(--sc-h-row);
    padding: var(--sc-s-1) var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: var(--sc-lh-tight);
    color: var(--sc-ink);
    text-align: left;
    cursor: pointer;
    white-space: nowrap;
  }
  .item:hover:not([aria-disabled='true']),
  .item:focus-visible {
    background: var(--sc-surface-sunk);
  }
  .item[aria-disabled='true'] {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
</style>
