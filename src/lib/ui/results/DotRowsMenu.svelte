<!-- The dot plot header's "Rows" control: a menu button showing the choice, over DotRowsList. The groups are the ones
     the plot's numbers came with. Escape is handled in the window capture phase, so it doesn't also close the floating
     inspector; a pointer outside or a scroll behind closes the menu. -->
<script lang="ts">
  import { tick } from 'svelte';
  import type { ResultInfo } from '../../backend';
  import { comparedOf, rowsButton, rowsOf } from '../../plot/dotRows';
  import { dotGroupsTag, results } from '../../state/results.svelte';
  import { closeOnScroll, popoverPlace, portal } from '../common/popover';
  import DotRowsList from './DotRowsList.svelte';

  let { info, identity, column }: { info: ResultInfo; identity: string | null; column: string } = $props();

  const data = $derived(results.dotGroups.get(dotGroupsTag(info.key, identity, column)));
  const choice = $derived(results.view(info.key)?.rows[column]);
  const compared = $derived(comparedOf(info, column));
  const now = $derived(rowsOf(choice, compared, data?.groups ?? []));

  let open = $state(false);
  let btn = $state<HTMLButtonElement>();
  let menu = $state<HTMLDivElement>();
  let place = $state('');
  const MENU_W = 260;

  async function toggle() {
    open = !open;
    if (!open || !btn) return;
    place = popoverPlace(btn.getBoundingClientRect(), window.innerWidth, window.innerHeight, MENU_W, 240);
    await tick();
    menu?.querySelector<HTMLButtonElement>('button[aria-checked="true"], button')?.focus();
  }
  function close(refocus: boolean) {
    open = false;
    if (refocus) btn?.focus();
  }
  $effect(() => (open ? closeOnScroll('[data-dotrows]', () => close(false)) : undefined));
  function docDown(e: PointerEvent) {
    const t = e.target as Element | null;
    if (open && !btn?.contains(t) && !t?.closest?.('[data-dotrows]')) close(false);
  }
  function winKey(e: KeyboardEvent) {
    if (open && e.key === 'Escape') {
      e.stopPropagation();
      close(true);
    }
  }
</script>

<svelte:document onpointerdown={docDown} />
<svelte:window onkeydowncapture={winKey} onresize={() => open && close(false)} />

<button bind:this={btn} type="button" class="btn btn-sm rows" data-sc="btn-secondary" data-dot-rows aria-haspopup="true" aria-expanded={open} disabled={!data?.groups.length} onclick={toggle}>
  {rowsButton(now.mode, now.kept.length, data?.groups.length ?? 0)}
</button>
{#if open && data}
  <div class="menu" role="group" aria-label="Rows" style={place} bind:this={menu} use:portal data-dotrows data-popover>
    <DotRowsList groups={data.groups} cells={data.n_cells} {choice} {compared} onchoose={(c) => results.setRows(info.key, column, c)} />
  </div>
{/if}

<style>
  .rows {
    flex: 0 0 auto;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .menu {
    position: fixed;
    z-index: 90;
    width: 260px;
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
  }
</style>
