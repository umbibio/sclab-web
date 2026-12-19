<!-- Log tab (Secondary.dc.html): chips Output, Events, Errors (count when above 0) and "Copy for bug report". Session memory only.
     Output is Python stdout/stderr per call, Events are step and restore events plus every toast, Errors are the
     tracebacks of failed calls. Newest at the bottom; follows the end unless scrolled up. -->
<script lang="ts">
  import { fmtClock, log } from '../../state/log.svelte';
  import { toasts } from '../../state/toasts.svelte';
  import { ui, type LogView } from '../../state/ui.svelte';
  import { bugReport } from './bugReport';

  const VIEWS: [LogView, string][] = [
    ['output', 'Output'],
    ['events', 'Events'],
    ['errors', 'Errors'],
  ];

  const output = $derived(log.output);
  const events = $derived(log.events);
  const errors = $derived(log.errors);
  const count = $derived(log.errorCount);
  const empty = $derived(ui.logView === 'output' ? !output.length : ui.logView === 'events' ? !events.length : !errors.length);

  let scroller = $state<HTMLElement>();
  let stick = true;

  function onScroll() {
    if (scroller) stick = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 24;
  }

  // follow the end unless the user scrolled up; a new chip starts at the end
  $effect(() => {
    void output;
    void events;
    void errors;
    void ui.logView;
    if (scroller && stick) scroller.scrollTop = scroller.scrollHeight;
  });

  function pick(v: LogView) {
    ui.logView = v;
    stick = true;
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(await bugReport());
      toasts.push('info', 'Report copied');
    } catch {
      toasts.push('error', "Can't copy · clipboard blocked");
    }
  }
</script>

<div class="log">
  <div class="bar">
    {#each VIEWS as [id, label] (id)}
      <button type="button" data-sc="chip" class="chip" class:on={ui.logView === id} aria-pressed={ui.logView === id} onclick={() => pick(id)}>
        {label}
        {#if id === 'errors' && count > 0}<span class="n">{count}</span>{/if}
      </button>
    {/each}
    <button type="button" class="btn copy" data-sc="btn-secondary" onclick={copy}>Copy for bug report</button>
  </div>

  <!-- svelte-ignore a11y_no_noninteractive_tabindex (a scrolling region needs keyboard focus) -->
  <div class="scroll" bind:this={scroller} onscroll={onScroll} tabindex="0" role="log" aria-label={VIEWS.find((v) => v[0] === ui.logView)?.[1]}>
    {#if empty}
      <p class="none">None yet</p>
    {:else if ui.logView === 'output'}
      {#each output as l (l.id)}
        <div class="ln" class:err={l.stream === 'stderr'} title={l.call || undefined}><span class="t">[{fmtClock(l.at)}]</span> {l.text}</div>
      {/each}
    {:else if ui.logView === 'events'}
      {#each events as l (l.id)}
        <div class="ln {l.level ?? ''}"><span class="t">[{fmtClock(l.at)}]</span> {#if l.src === 'toast'}<span class="t tag">toast ·</span>{/if}{l.text}</div>
      {/each}
    {:else}
      {#each errors as l (l.id)}
        <div class="ln err">
          <span class="t">[{fmtClock(l.at)}]</span> {l.where} · {l.type}: {l.message}
          {#if l.traceback}<pre class="tb">{l.traceback.trimEnd()}</pre>{/if}
        </div>
      {/each}
    {/if}
  </div>
</div>

<style>
  .log {
    flex: 1 1 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .bar {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3) 0;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    height: var(--sc-h-sm);
    padding: 0 var(--sc-s-2);
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface);
    color: var(--sc-ink);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    line-height: 1;
    cursor: pointer;
  }
  .chip.on {
    border-color: var(--sc-ink);
    background: var(--sc-ink);
    color: var(--sc-on-accent);
    font-weight: var(--sc-fw-semibold);
  }
  .n {
    font-variant-numeric: tabular-nums;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
    opacity: 0.8;
  }
  .copy {
    margin-left: auto;
  }
  .scroll {
    flex: 1 1 0;
    min-height: 0;
    margin: var(--sc-s-2) var(--sc-s-3) var(--sc-s-3);
    padding: var(--sc-s-3);
    overflow: auto;
    scrollbar-gutter: stable;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-code);
    color: var(--sc-ink-2);
  }
  .ln {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .t {
    color: var(--sc-muted);
  }
  .tag {
    margin-right: 1ch;
  }
  .err,
  .error {
    color: var(--sc-danger-ink);
  }
  .warning {
    color: var(--sc-warn-ink);
  }
  .tb {
    margin: var(--sc-s-1) 0 var(--sc-s-2);
    padding-left: var(--sc-s-3);
    border-left: 2px solid var(--sc-danger-line);
    font: inherit;
    white-space: pre-wrap;
  }
  .none {
    font-family: var(--sc-font-ui);
    color: var(--sc-muted);
  }
</style>
