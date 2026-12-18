<!-- Pipeline chip (LayoutB.dc.html step row): status icon, number, short label. One chip per workflow slot (a
     repeated step is labeled by its slot, "Neighbors · PCA"). Current = accent-soft with a 2 px accent edge (border
     plus inset); unavailable = dashed, with the reason in the tooltip. The label is capped at 180 px with an
     ellipsis; the tooltip always carries the full label. Colours come from the theme's chip roles (chip-*; the defaults are
     today's white chips): current, done (ran), todo, off (unavailable). -->
<script lang="ts">
  import { clock } from '../../state/clock.svelte';
  import { steps, type StepItem } from '../../state/steps.svelte';
  import { ranTip } from '../../state/ranmarks';
  import { ROLES_TIP } from '../../state/expression';
  import Icon from '../Icon.svelte';
  import StatusIcon from '../common/StatusIcon.svelte';
  import PluginMark from './PluginMark.svelte';
  import { queue } from '../../state/queue.svelte';
  import { QUEUE_TEXT } from '../../state/queueModel';

  /** `last`: a chip of the workflow row, which carries the last-run dot (a step outside the row gets none) */
  let { item, num = '', removable = false, last = false }: { item: StepItem; num?: string; removable?: boolean; last?: boolean } = $props();

  const st = $derived(steps.status(item.key));
  /** the step queue's marks (not while it runs): queued (clock, "Queued · 2nd"), not run (amber dash, the reason) */
  const qmark = $derived(st === 'running' ? null : queue.isQueued(item.key) ? 'queued' : queue.notRunOf(item.key) ? 'notrun' : null);
  const selected = $derived(steps.sel === item.key);
  const text = $derived(
    qmark === 'queued'
      ? QUEUE_TEXT.chipTip(queue.position(item.key))
      : qmark === 'notrun'
        ? QUEUE_TEXT.notRun(queue.notRunOf(item.key))
        : steps.statusText(item.key, clock.since(steps.job.startedAt)),
  );
  /** cells its last run saw, when a Keep / Drop came after it (0: not marked) */
  const ran = $derived(steps.ranOn(item.key));
  /** ran before the layer roles changed: the same mark, its own tooltip */
  const expr = $derived(steps.exprMarked(item.key));
  const ranText = $derived([ran ? ranTip(ran) : '', expr ? ROLES_TIP : ''].filter(Boolean).join(' · '));
  /** "Last run · 14:03" when this chip is the last run's (the tooltip adds it before any "Ran on" text) */
  const lastTip = $derived(last ? steps.lastRunTip(item.key) : '');
  const tip = $derived(`${item.label}${text ? ` · ${text}` : ''}${lastTip ? ` · ${lastTip}` : ''}${ranText ? ` · ${ranText}` : ''}`);
  /** which chip role the state sheet's hover rules key on */
  const kind = $derived(selected ? 'current' : st === 'unavailable' ? 'off' : st === 'ok' ? 'done' : 'todo');
</script>

<button
  type="button"
  data-sc="pipe"
  data-chip-st={kind}
  aria-pressed={selected}
  aria-label="{num ? `${num} ` : ''}{item.label}{text ? `, ${text}` : ''}{ranText ? `, ${ranText}` : ''}"
  title={tip}
  class:selected
  class:unavail={st === 'unavailable'}
  class:done={kind === 'done'}
  class:removable
  onclick={() => steps.pick(item.key)}
>
  <StatusIcon st={qmark ?? st} size={14} chip={selected ? 'current' : 'other'} />
  {#if num}<span class="num">{num}</span>{/if}
  <span class="lbl">{item.short}</span>
  <PluginMark name={item.step.name} />
  {#if ran || expr}<Icon name="clock" size={12} class="mark" />{/if}
  {#if lastTip}<span class="last" aria-hidden="true"></span>{/if}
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
    border: 1px solid var(--sc-chip-line, var(--sc-line));
    background: var(--sc-chip-bg, var(--sc-surface));
    color: var(--sc-chip-ink, var(--sc-ink));
    cursor: pointer;
    white-space: nowrap;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: 1;
  }
  button.removable {
    padding-right: 28px;
  }
  .done {
    border-color: var(--sc-chip-done-line, var(--sc-line));
    background: var(--sc-chip-done-bg, var(--sc-surface));
    color: var(--sc-chip-done-ink, var(--sc-ink));
  }
  .unavail {
    border-style: dashed;
    border-color: var(--sc-chip-off-line, var(--sc-line-strong));
    background: var(--sc-chip-off-bg, var(--sc-surface-2));
    color: var(--sc-chip-off-ink, var(--sc-ink-2));
  }
  .selected {
    background: var(--sc-chip-current-bg, var(--sc-accent-soft));
    border: 1px solid var(--sc-chip-current-line, var(--sc-accent));
    box-shadow: inset 0 0 0 1px var(--sc-chip-current-line, var(--sc-accent));
    color: var(--sc-chip-current-ink, var(--sc-ink));
  }
  .num {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-chip-num, var(--sc-muted));
  }
  .done .num {
    color: var(--sc-chip-done-num, var(--sc-muted));
  }
  .selected .num {
    color: var(--sc-chip-current-num, var(--sc-accent-ink));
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
  button :global(.mark) {
    flex: 0 0 auto;
    color: var(--sc-muted);
  }
  .last {
    flex: 0 0 auto;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--sc-accent);
  }
  .selected .lbl {
    font-weight: var(--sc-fw-semibold);
  }
</style>
