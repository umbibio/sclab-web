<!-- Pipeline chip (LayoutB.dc.html step row): status icon, number, short label. One chip per workflow slot (a
     repeated step is labeled by its slot, "Neighbors · PCA"). Current = accent-soft with a 2 px accent edge (border
     plus inset); unavailable = dashed, with the reason in the tooltip. The label is capped at 180 px with an
     ellipsis; the tooltip always carries the full label. -->
<script lang="ts">
  import { clock } from '../../state/clock.svelte';
  import { steps, type StepItem } from '../../state/steps.svelte';
  import StatusIcon from '../common/StatusIcon.svelte';

  let { item, num = '', removable = false }: { item: StepItem; num?: string; removable?: boolean } = $props();

  const st = $derived(steps.status(item.key));
  const selected = $derived(steps.sel === item.key);
  const text = $derived(steps.statusText(item.key, clock.since(steps.job.startedAt)));
  const tip = $derived(`${item.label}${text ? ` · ${text}` : ''}`);
</script>

<button
  type="button"
  data-sc="pipe"
  aria-pressed={selected}
  aria-label="{num ? `${num} ` : ''}{item.label}{text ? `, ${text}` : ''}"
  title={tip}
  class:selected
  class:unavail={st === 'unavailable'}
  class:removable
  onclick={() => steps.pick(item.key)}
>
  <StatusIcon {st} size={14} />
  {#if num}<span class="num">{num}</span>{/if}
  <span class="lbl">{item.short}</span>
</button>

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
