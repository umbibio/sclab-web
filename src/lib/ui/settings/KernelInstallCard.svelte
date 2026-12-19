<!-- A kernel install's progress card (state/packages KernelRun): "Installing scrublet", "uv pip install · 0:42", the
     manager's last output line (one line, ellipsis), "Show output" (the whole output, scrolled to the end; Copy output),
     Stop (asks first: the environment may be left partly installed). Done: "Installed scrublet 0.2.3". Failed: "Install
     failed · <last error line>", the output open, the command to copy. Installed while an old version was imported:
     "Installed · restart the kernel to use it" + Restart kernel. In Settings → Packages under the feature's row, and in
     the job card of a step's "Install and run" (`head` false: the job card has the title). -->
<script lang="ts">
  import { clock } from '../../state/clock.svelte';
  import { kernelRestart } from '../../state/kernelRestart.svelte';
  import { packages } from '../../state/packages.svelte';
  import Icon from '../Icon.svelte';

  let { feature, head = true }: { feature: string; head?: boolean } = $props();

  const r = $derived(packages.runs[feature]);
  /** "0:42", "12:05" */
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const secs = $derived(!r ? 0 : r.state === 'installing' ? clock.since(r.startedAt) : Math.max(0, Math.round((r.endedAt - r.startedAt) / 1000)));
  const last = $derived(r?.lines[r.lines.length - 1] ?? '');
  const title = $derived(
    !r
      ? ''
      : r.state === 'installing'
        ? `Installing ${feature}`
        : r.state === 'failed'
          ? `Install failed · ${r.message}`
          : r.state === 'restart'
            ? 'Installed · restart the kernel to use it'
            : `Installed ${feature}${r.version ? ` ${r.version}` : ''}`,
  );

  /** Stop asks first */
  let asking = $state(false);
  let open = $state(false);
  let copied = $state<'' | 'cmd' | 'out'>('');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pre = $state<HTMLPreElement | null>(null);

  // a failure opens the output; the ask goes with the install
  $effect(() => {
    if (r?.state === 'failed') open = true;
    if (r?.state !== 'installing') asking = false;
  });
  // the output follows its end
  $effect(() => {
    void r?.lines.length;
    if (pre && open) pre.scrollTop = pre.scrollHeight;
  });
  $effect(() => () => clearTimeout(timer));

  function copy(what: 'cmd' | 'out', text: string) {
    try {
      void navigator.clipboard?.writeText(text);
    } catch {
      /* clipboard refused */
    }
    copied = what;
    clearTimeout(timer);
    timer = setTimeout(() => (copied = ''), 1500);
  }
</script>

{#if r}
  <div class="kic" class:failed={r.state === 'failed'} role="status" aria-live="polite" aria-label="Install {feature}">
    {#if head}
      <div class="t">
        {#if r.state === 'installing'}
          <Icon name="loader-circle" size={16} spin style="color:var(--sc-run)" />
        {:else if r.state === 'failed'}
          <Icon name="circle-x" size={16} style="color:var(--sc-danger)" />
        {:else if r.state === 'restart'}
          <Icon name="triangle-alert" size={16} style="color:var(--sc-warn)" />
        {:else}
          <Icon name="circle-check" size={16} style="color:var(--sc-ok)" />
        {/if}
        <span class="tt" title={title}>{title}</span>
      </div>
    {/if}
    {#if r.state === 'installing'}
      <span class="detail">{r.tool} · {mmss(secs)}</span>
      <code class="last" title={last}>{last || ' '}</code>
    {/if}
    {#if r.state === 'failed' && r.command}
      <div class="cmdrow">
        <code class="cmd">{r.command}</code>
        <button type="button" class="btn btn-sm" data-sc="btn-secondary" aria-label="Copy {r.command}" onclick={() => copy('cmd', r.command)}
          >{copied === 'cmd' ? 'Copied' : 'Copy'}</button
        >
      </div>
    {/if}
    {#if r.lines.length}
      <details bind:open>
        <summary>Show output</summary>
        <pre class="out" bind:this={pre}>{r.lines.join('\n')}</pre>
        <button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={() => copy('out', r.lines.join('\n'))}
          >{copied === 'out' ? 'Copied' : 'Copy output'}</button
        >
      </details>
    {/if}
    {#if r.state === 'installing'}
      <div class="act">
        {#if asking}
          <span class="ask">Stop the install? · The environment may be left partly installed</span>
          <button type="button" class="btn btn-sm" data-sc="btn-danger" disabled={!packages.canCancel(feature)} onclick={() => packages.cancel(feature)}>Stop</button>
          <button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={() => (asking = false)}>Keep running</button>
        {:else}
          <button
            type="button"
            class="btn btn-sm"
            data-sc="btn-secondary"
            aria-label="Stop installing {feature}"
            disabled={!packages.canCancel(feature)}
            title={packages.canCancel(feature) ? undefined : 'Waiting for another install'}
            onclick={() => (asking = true)}>Stop</button
          >
        {/if}
      </div>
    {:else if r.state === 'restart'}
      <div class="act">
        <button
          type="button"
          class="btn btn-sm"
          data-sc="btn-primary"
          disabled={!!kernelRestart.block}
          title={kernelRestart.block || undefined}
          onclick={() => kernelRestart.ask()}>Restart kernel</button
        >
      </div>
    {/if}
  </div>
{/if}

<style>
  .kic {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
  }
  .t {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-width: 0;
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
  }
  .kic.failed .t {
    color: var(--sc-danger-ink);
  }
  .tt {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .t :global(svg) {
    flex: 0 0 auto;
  }
  .detail {
    color: var(--sc-ink-2);
    font-variant-numeric: tabular-nums;
  }
  .last {
    display: block;
    min-width: 0;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cmdrow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-width: 0;
  }
  .cmd {
    flex: 1 1 auto;
    min-width: 0;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink);
    overflow-wrap: anywhere;
    user-select: all;
  }
  details {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  summary {
    cursor: pointer;
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
  }
  .out {
    margin: var(--sc-s-1) 0;
    max-height: calc(12 * 1.45em);
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-2);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface-2);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    line-height: 1.45;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    color: var(--sc-ink-2);
  }
  .act {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .ask {
    color: var(--sc-ink);
  }
</style>
