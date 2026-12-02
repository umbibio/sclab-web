<!-- Pipeline chip (LayoutB.dc.html step row): status icon, number, short label. One chip per workflow slot (a
     repeated step is labeled by its slot, "Neighbors · PCA"). Current = accent-soft with a 2 px accent edge (border
     plus inset); unavailable = dashed, with the reason in the tooltip. The label is capped at 180 px with an
     ellipsis; the tooltip always carries the full label. A workflow slot's chip has a context menu (right-click, the
     ContextMenu key or Shift+F10): Remove from workflow (ChipMenu). -->
<script lang="ts">
  import { clock } from '../../state/clock.svelte';
  import { steps, type StepItem } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import ChipMenu from './ChipMenu.svelte';
  import StatusIcon from '../common/StatusIcon.svelte';

  let { item, num = '', removable = false }: { item: StepItem; num?: string; removable?: boolean } = $props();

  const st = $derived(steps.status(item.key));
  const selected = $derived(steps.sel === item.key);
  const text = $derived(steps.statusText(item.key, clock.since(steps.job.startedAt)));
  const tip = $derived(`${item.label}${text ? ` · ${text}` : ''}`);

  let chip: HTMLButtonElement;
  let menuAt = $state<{ x: number; y: number } | null>(null);
  const hasMenu = $derived(!!item.slot && !ui.viewOnly);

  function onContext(e: MouseEvent) {
    if (!hasMenu) return;
    e.preventDefault();
    // the ContextMenu key fires contextmenu too, with no pointer position: open under the chip then
    if (e.button !== 2 || (!e.clientX && !e.clientY)) openBelow();
    else menuAt = { x: e.clientX, y: e.clientY };
  }
  function onKey(e: KeyboardEvent) {
    if (!hasMenu || !(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return;
    e.preventDefault();
    openBelow();
  }
  function openBelow() {
    const r = chip.getBoundingClientRect();
    menuAt = { x: r.left, y: r.bottom + 4 };
  }
  function closeMenu(refocus: boolean) {
    menuAt = null;
    if (refocus) chip?.focus();
  }
</script>

<button
  bind:this={chip}
  type="button"
  data-sc="pipe"
  aria-pressed={selected}
  aria-haspopup={hasMenu ? 'menu' : undefined}
  aria-expanded={hasMenu ? !!menuAt : undefined}
  aria-label="{num ? `${num} ` : ''}{item.label}{text ? `, ${text}` : ''}"
  title={tip}
  class:selected
  class:unavail={st === 'unavailable'}
  class:removable
  onclick={() => steps.pick(item.key)}
  oncontextmenu={onContext}
  onkeydown={onKey}
>
  <StatusIcon {st} size={14} />
  {#if num}<span class="num">{num}</span>{/if}
  <span class="lbl">{item.short}</span>
</button>
{#if menuAt}<ChipMenu key={item.key} x={menuAt.x} y={menuAt.y} onclose={closeMenu} />{/if}

<style>
  button {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    flex: 0 0 auto;
    height: var(--sc-h-sm);
    padding: 0 var(--sc-s-2);
    border-radius: var(--sc-r-sm);
    border: 1px solid var(--sc-line);
    background: var(--sc-surface);
    color: var(--sc-ink);
    cursor: pointer;
    white-space: nowrap;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: 1;
  }
  button.removable {
    padding-right: 28px;
  }
  .unavail {
    border-style: dashed;
    border-color: var(--sc-line-strong);
    background: var(--sc-surface-2);
    color: var(--sc-ink-2);
  }
  .selected {
    background: var(--sc-accent-soft);
    border: 1px solid var(--sc-accent);
    box-shadow: inset 0 0 0 1px var(--sc-accent);
  }
  .num {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-muted);
  }
  .selected .num {
    color: var(--sc-accent-ink);
  }
  .lbl {
    min-width: 0;
    max-width: 180px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    line-height: normal;
    font-weight: var(--sc-fw-medium);
  }
  .selected .lbl {
    font-weight: var(--sc-fw-semibold);
  }
</style>
