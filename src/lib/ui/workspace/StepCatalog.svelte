<!-- All steps catalog (LayoutB.dc.html): search, then the active workflow's slots under its name (numbered like the
     chips; a slot whose condition fails is unnumbered and dashed, with the reason), then the other steps by sclab's
     category (Processing, Analysis, ...); a download icon on steps installed on demand; last, under Help, "Keyboard
     shortcuts" (opens the "?" dialog) and "Report a problem". Arrow keys move the
     highlight, Enter opens the step, Esc closes. Navigation only: any step runs any number of times. -->
<script lang="ts">
  import { clock } from '../../state/clock.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { ui } from '../../state/ui.svelte';
  import StatusIcon from '../common/StatusIcon.svelte';
  import PluginMark from './PluginMark.svelte';
  import Icon from '../Icon.svelte';
  import { mb, steps, type CatalogRow } from '../../state/steps.svelte';
  import { queue } from '../../state/queue.svelte';
  import { QUEUE_TEXT } from '../../state/queueModel';
  import { openShortcuts } from '../../state/shortcuts.svelte';
  import { REPORT_TEXT } from '../../reportProblem';
  import { reportProblem } from '../../state/reportProblem.svelte';
  import { KEYS, keysText, SHORTCUTS_TEXT } from '../../util/shortcuts';

  /** the row that opens the keyboard shortcuts (not a step) */
  const KEYS_ROW = '\u0000shortcuts';
  /** the row that opens "Report a problem" (not a step) */
  const REPORT_ROW = '\u0000report';

  let {
    focusOnMount,
    onenter,
    onleave,
    onpin,
  }: { focusOnMount: boolean; onenter: (e: PointerEvent) => void; onleave: () => void; onpin: () => void } = $props();

  let input: HTMLInputElement;
  let panel: HTMLDivElement;
  /** Shift left so the panel stays 8 px inside the viewport ("All steps" can sit near the right edge). */
  let shift = $state(0);
  $effect(() => {
    const fit = () => {
      const anchor = (panel.offsetParent as HTMLElement | null)?.getBoundingClientRect().left ?? 0;
      shift = Math.min(0, window.innerWidth - 8 - (anchor + panel.offsetWidth));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  });

  const groups = $derived.by(() => {
    const q = ui.catQuery.trim().toLowerCase();
    const match = ({ item: i }: CatalogRow) =>
      !q || i.label.toLowerCase().includes(q) || i.short.toLowerCase().includes(q) || i.step.label.toLowerCase().includes(q);
    return steps.catalog.map((g) => ({ ...g, rows: g.rows.filter(match) })).filter((g) => g.rows.length);
  });
  const keysRow = $derived.by(() => {
    const q = ui.catQuery.trim().toLowerCase();
    return !q || SHORTCUTS_TEXT.title.toLowerCase().includes(q) || SHORTCUTS_TEXT.catalogGroup.toLowerCase().includes(q);
  });
  const reportRow = $derived.by(() => {
    const q = ui.catQuery.trim().toLowerCase();
    return !q || REPORT_TEXT.title.toLowerCase().includes(q) || SHORTCUTS_TEXT.catalogGroup.toLowerCase().includes(q);
  });
  const flat = $derived([...groups.flatMap((g) => g.rows.map((r) => r.key)), ...(keysRow ? [KEYS_ROW] : []), ...(reportRow ? [REPORT_ROW] : [])]);
  const hi = $derived(Math.min(ui.catIndex, Math.max(0, flat.length - 1)));

  /** A Zarr in view only: a step asks to load first (too large: rows disabled). Every step for now (steps.needsLoad). */
  const lazy = $derived(ui.viewOnly ? dataset.lazy : null);

  function pick(name: string) {
    if (name === KEYS_ROW) {
      ui.closeCatalog();
      openShortcuts();
      return;
    }
    if (name === REPORT_ROW) {
      ui.closeCatalog();
      reportProblem.show();
      return;
    }
    if (lazy && steps.needsLoad(name)) {
      if (!lazy.tooLarge) steps.askLoad({ open: name });
      return;
    }
    ui.closeCatalog();
    ui.section = 'analyze';
    steps.pick(name);
  }

  function onKey(e: KeyboardEvent) {
    const n = flat.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!n) return;
      ui.catIndex = (hi + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (n) pick(flat[hi]);
    }
  }

  /** A hover-opened panel does not take focus; a click, Ctrl+K or typing a letter does (the parent calls this). */
  export function focus() {
    input?.focus();
  }

  $effect(() => {
    if (focusOnMount) input?.focus();
  });
</script>

<div data-catalog role="dialog" aria-label="All steps" tabindex="-1" class="panel" bind:this={panel} style:left="{shift}px" onpointerenter={onenter} onpointerleave={onleave} onpointerdown={onpin}>
  <div class="search">
    <span class="wrap">
      <input
        name="step-catalog-search"
        bind:this={input}
        class="field"
        data-sc="field"
        data-catalog-input="1"
        type="search"
        placeholder="Search steps"
        aria-label="Search steps"
        autocomplete="off"
        bind:value={ui.catQuery}
        oninput={() => (ui.catIndex = 0)}
        onkeydown={onKey}
      />
      <Icon name="search" size={16} class="search-ico" />
    </span>
  </div>
  <div class="list">
    {#each groups as g (g.id)}
      <div role="group" aria-label={g.label} class="group">
        <span class="head">{g.label}</span>
        {#each g.rows as r (r.key)}
          {@const key = r.key}
          {@const st = steps.status(key)}
          {@const selected = steps.sel === key}
          {@const qmark = st === 'running' ? null : queue.isQueued(key) ? 'queued' : queue.notRunOf(key) ? 'notrun' : null}
          {@const text = qmark === 'queued' ? QUEUE_TEXT.chipTip(queue.position(key)) : qmark === 'notrun' ? QUEUE_TEXT.notRun(queue.notRunOf(key)) : steps.statusText(key, clock.since(steps.job.startedAt))}
          {@const big = !!lazy?.tooLarge && steps.needsLoad(key)}
          {@const lastTip = steps.lastRunTip(key)}
          {@const why = big ? 'Too large to load' : r.why || (st === 'unavailable' ? (steps.reasons(key).unavailable ?? steps.catalogWhy(key)) : '')}
          <button
            type="button"
            data-sc="row"
            aria-pressed={selected}
            aria-disabled={big || undefined}
            title={big ? 'Too large to load · view only' : `${r.item.label}${text ? ` · ${text}` : ''}${lastTip ? ` · ${lastTip}` : ''}`}
            class:selected
            class:hi={flat[hi] === key}
            class:unavail={st === 'unavailable' || big}
            class:off={big}
            onclick={() => pick(key)}
          >
            <StatusIcon st={qmark ?? st} />
            {#if r.num}<span class="num sc-num">{r.num}</span>{/if}
            <span class="lbl">{r.item.label}</span>
            <PluginMark name={r.item.step.name} />
            {#if why}<span class="why">{why}</span>{/if}
            {#if lastTip}<span class="last">Last run</span>{/if}
            {#if r.item.step.install}
              <span class="dl" title="Installs {r.item.step.install.label} · {mb(r.item.step.install.bytes)}"><Icon name="download" size={14} /></span>
            {/if}
          </button>
        {/each}
      </div>
    {/each}
    {#if keysRow || reportRow}
      <div role="group" aria-label={SHORTCUTS_TEXT.catalogGroup} class="group">
        <span class="head">{SHORTCUTS_TEXT.catalogGroup}</span>
        {#if keysRow}
          <button type="button" data-sc="row" data-catalog-keys class:hi={flat[hi] === KEYS_ROW} title="{SHORTCUTS_TEXT.title} · {keysText(KEYS.help)}" onclick={() => pick(KEYS_ROW)}>
            <span class="lbl">{SHORTCUTS_TEXT.title}</span>
            <kbd>{keysText(KEYS.help)}</kbd>
          </button>
        {/if}
        {#if reportRow}
          <button type="button" data-sc="row" data-catalog-report class:hi={flat[hi] === REPORT_ROW} title={REPORT_TEXT.title} onclick={() => pick(REPORT_ROW)}>
            <span class="lbl">{REPORT_TEXT.title}</span>
          </button>
        {/if}
      </div>
    {/if}
    {#if !flat.length}
      <p class="empty">No steps match</p>
    {/if}
  </div>
</div>

<style>
  .panel {
    position: absolute;
    z-index: 30;
    top: calc(100% + var(--sc-s-2));
    left: 0;
    width: 400px;
    max-height: 520px;
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    overflow: hidden;
    cursor: default;
    text-align: left;
    font-weight: var(--sc-fw-regular);
    line-height: var(--sc-lh-body);
    color: var(--sc-ink);
    white-space: normal;
  }
  .search {
    flex: 0 0 auto;
    padding: var(--sc-s-2);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .wrap {
    position: relative;
    display: block;
  }
  .wrap input {
    padding-left: 34px;
  }
  .wrap :global(.search-ico) {
    position: absolute;
    left: 10px;
    top: 50%;
    margin-top: -8px;
    color: var(--sc-muted);
    pointer-events: none;
  }
  .list {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: 0 var(--sc-s-1) var(--sc-s-2);
  }
  .head {
    display: block;
    padding: var(--sc-s-3) var(--sc-s-2) var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    line-height: 16px;
    color: var(--sc-muted);
  }
  .dl {
    flex: 0 0 auto;
    display: inline-flex;
    color: var(--sc-muted);
  }
  button {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    width: 100%;
    min-height: var(--sc-h-row);
    padding: 0 var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    cursor: pointer;
    text-align: left;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: var(--sc-lh-tight);
    color: var(--sc-ink);
    background: transparent;
  }
  button.unavail {
    color: var(--sc-faint);
  }
  button.off {
    cursor: not-allowed;
  }
  button.hi {
    background: var(--sc-surface-sunk);
  }
  button.selected {
    background: var(--sc-accent-soft);
  }
  button.selected.hi {
    background: var(--sc-accent-soft-hover);
  }
  .num {
    flex: 0 0 auto;
    min-width: 12px;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-muted);
  }
  .lbl {
    flex: 1 1 auto;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .selected .lbl {
    font-weight: var(--sc-fw-semibold);
  }
  .last {
    flex: 0 0 auto;
    box-sizing: border-box;
    height: 18px;
    padding: 0 var(--sc-s-1);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-sm);
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-muted);
    white-space: nowrap;
  }
  .why {
    flex: 0 1 auto;
    min-width: 0;
    max-width: 180px;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    white-space: nowrap;
  }
  kbd {
    flex: 0 0 auto;
    min-width: 18px;
    padding: 0 4px;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    font-family: var(--sc-font-mono);
    font-size: 11px;
    line-height: 16px;
    text-align: center;
    color: var(--sc-muted);
  }
  .empty {
    padding: var(--sc-s-3) var(--sc-s-2);
    color: var(--sc-muted);
  }
</style>
