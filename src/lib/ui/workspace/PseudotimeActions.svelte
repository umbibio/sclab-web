<!-- Guided Pseudotime's action buttons (StepPanel.dc.html `pseudotime` actions): Plot signal (a plot tab), Plot fitted
     curve (over the main plot; again: hide it). Secondary buttons; off with the reason as their tooltip, locked in view
     only. The start is the panel's Start (StartControls). -->
<script lang="ts">
  import { pseudotime } from '../../state/pseudotime.svelte';
  import { ui } from '../../state/ui.svelte';
  import Icon from '../Icon.svelte';

  let { key }: { key: string } = $props();

  // Plot signal is hidden for Principal curve: it would show Polar's order (Mockups 2026-12-06)
  const actions = $derived([
    ...(pseudotime.isPrincipal(key) ? [] : [{ id: 'signal' as const, label: 'Plot signal', run: () => pseudotime.plotSignal(key) }]),
    { id: 'curve' as const, label: pseudotime.curveShown(key) ? 'Hide fitted curve' : 'Plot fitted curve', run: () => pseudotime.toggleCurve(key) },
  ]);
</script>

<div class="actions">
  {#each actions as a (a.id)}
    {@const why = pseudotime.actionBlock(key, a.id)}
    {@const mine = pseudotime.pending === a.id}
    <button type="button" class="btn" data-sc="btn-secondary" disabled={!!why || mine} title={why || undefined} aria-busy={mine} onclick={a.run}>
      <Icon name={mine ? 'loader-circle' : ui.viewOnly ? 'lock' : 'chart-column'} size={16} spin={mine} />
      {a.label}
    </button>
  {/each}
</div>

<style>
  .actions {
    display: flex;
    gap: var(--sc-s-2);
    flex-wrap: wrap;
  }
</style>
