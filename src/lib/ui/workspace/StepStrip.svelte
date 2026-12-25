<!-- The step header's strip (docs/contracts/progress-strip.md): a 28 px row under the title row, always present, so the
     settings below it never move. Its own step's state only (state/progressStrip.ts): "Not run yet", "Ran 4 min ago ·
     12 s" with "View results" on the right when the step has results, "Queued · 2nd · after PCA" with "Remove from queue", "Running · 1:23" with Cancel and a 2 px bar along the
     bottom hairline (determinate with progress, else a slow sliding segment), amber "Running · 3:10 · see jobs" when the
     run needs a decision (the tray has it), "Failed · <first line>" with Details (a popover: the full message and Copy),
     amber "Not run · PCA failed", "Stopped · 0:42"; and the step's own file upload (Attach Metadata's table). Another
     step's run never shows here. -->
<script lang="ts">
  import { nb } from '../../nb';
  import { clock } from '../../state/clock.svelte';
  import { lab } from '../../state/lab.svelte';
  import { progress } from '../../state/progress.svelte';
  import { STRIP_TEXT, stripView, type StripRunning } from '../../state/progressStrip';
  import { queue } from '../../state/queue.svelte';
  import { QUEUE_TEXT } from '../../state/queueModel';
  import { runtime } from '../../state/runtime.svelte';
  import { steps } from '../../state/steps.svelte';
  import ViewsLink from '../results/ViewsLink.svelte';
  import Icon from '../Icon.svelte';

  /** `views`: the done state shows "View results" on the right (when the step has results to view) */
  let { key, views = false }: { key: string; views?: boolean } = $props();

  const job = $derived(steps.job);
  /** this step's own job (a step run or one of its actions), not an export, a load or a dataset job */
  const mine = $derived(job.phase !== 'idle' && !!key && job.step === key && !job.export && !job.load && !job.dataset);
  const running = $derived<StripRunning | null>(
    mine && job.phase !== 'idle'
      ? {
          phase: job.phase,
          secs: clock.since(job.startedAt),
          stage: job.phase === 'installing' ? `Installing ${job.install}` : job.part || job.stage,
          progress: job.progress,
          interrupt: runtime.backend.canInterrupt,
        }
      : null,
  );
  const queued = $derived(queue.isQueued(key) || (queue.starting === key && !mine) ? { pos: queue.position(key), after: queue.after(key) } : null);
  const file = $derived(progress.files[key] ?? null);
  const v = $derived(
    stripView({
      running,
      file,
      queued,
      notRun: queue.notRunOf(key),
      run: steps.runs[key] ?? null,
      changed: steps.status(key) === 'ok' && steps.settingsChanged(key),
      now: clock.now,
    }),
  );
  const pct = $derived(v.bar?.progress == null ? null : Math.round(v.bar.progress * 100));

  let pop = $state(false);
  let copied = $state(false);
  $effect(() => {
    if (!v.details) pop = false;
  });

  function cancel() {
    if (v.cancelOff) return;
    if (file) file.onCancel?.();
    else lab.cancel(steps.jobLabel(key), () => steps.cancel());
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(v.details);
      copied = true;
      setTimeout(() => (copied = false), 1500);
    } catch {
      // no clipboard here: the text stays selectable
    }
  }
  function docDown(e: PointerEvent) {
    if (pop && !(e.target as HTMLElement | null)?.closest?.('[data-strip-pop-wrap]')) pop = false;
  }
  function docKey(e: KeyboardEvent) {
    if (pop && e.key === 'Escape') {
      e.preventDefault();
      pop = false;
    }
  }
</script>

<svelte:document onpointerdown={docDown} onkeydown={docKey} />

<div class="strip tone-{v.tone}" data-strip={v.state} data-strip-pop-wrap>
  <span class="left" role="status" aria-live="polite" title={v.tip || undefined}>
    {#if v.icon === 'check'}
      <Icon name="check" size={14} style="color:var(--sc-ok)" />
    {:else if v.icon === 'clock'}
      <Icon name="clock" size={14} />
    {/if}
    <span class="txt" class:sc-num={v.state === 'running' || v.state === 'stopping'}>{nb(v.text)}</span>
    {#if v.seeJobs}
      <span class="sep" aria-hidden="true">·</span>
      <button type="button" class="quiet see" data-see-jobs onclick={() => progress.openTray()}>{STRIP_TEXT.seeJobs}</button>
    {/if}
  </span>
  <span class="right">
    {#if v.state === 'done' && views}<ViewsLink step={key} />{/if}
    {#if v.details}
      <button type="button" class="quiet" data-strip-details aria-haspopup="dialog" aria-expanded={pop} onclick={() => (pop = !pop)}>{STRIP_TEXT.details}</button>
    {/if}
    {#if v.remove}
      <button type="button" class="quiet" data-strip-remove onclick={() => queue.remove(key)}>{QUEUE_TEXT.remove}</button>
    {/if}
    {#if v.cancel}
      <button type="button" class="quiet" data-strip-cancel disabled={v.cancelOff} onclick={cancel}>{STRIP_TEXT.cancel}</button>
    {/if}
  </span>
  {#if v.bar}
    <div class="bar" aria-hidden="true">
      {#if pct != null}<div class="fill" style="width:{pct}%"></div>{:else}<div class="slide"></div>{/if}
    </div>
  {/if}
  {#if pop && v.details}
    <div class="pop" role="dialog" aria-label={STRIP_TEXT.details}>
      <pre>{v.details}</pre>
      <div class="popact">
        <button type="button" class="btn" data-sc="btn-secondary" data-strip-copy onclick={copy}>{copied ? STRIP_TEXT.copied : STRIP_TEXT.copy}</button>
      </div>
    </div>
  {/if}
</div>

<style>
  .strip {
    position: relative;
    flex: 0 0 auto;
    height: 28px;
    margin: 0 calc(-1 * var(--sc-s-3));
    padding: 0 var(--sc-s-3);
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    font-size: 12px;
    line-height: 1;
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .left {
    flex: 1 1 auto;
    min-width: 0;
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    overflow: hidden;
    white-space: nowrap;
  }
  .txt {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tone-muted .left {
    color: var(--sc-muted);
  }
  .tone-ink .left {
    color: var(--sc-ink-2);
  }
  .tone-warn .left {
    color: var(--sc-warn-ink);
  }
  .tone-danger .left {
    color: var(--sc-danger-ink);
  }
  .right {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-3);
  }
  .sep {
    flex: 0 0 auto;
  }
  .quiet {
    border: 0;
    background: none;
    padding: 0;
    font: inherit;
    font-size: 12px;
    color: var(--sc-muted);
    cursor: pointer;
    white-space: nowrap;
  }
  .quiet:hover:not(:disabled) {
    color: var(--sc-ink);
    text-decoration: underline;
  }
  .quiet:disabled {
    cursor: default;
    opacity: 0.6;
  }
  .see {
    color: inherit;
    text-decoration: underline;
  }
  .bar {
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    height: 2px;
    overflow: hidden;
  }
  .fill {
    height: 2px;
    background: var(--sc-accent);
    transition: width var(--sc-dur-2) linear;
  }
  .slide {
    width: 30%;
    height: 2px;
    background: var(--sc-accent);
    animation: sc-sweep calc(var(--sc-dur-sweep) * 2) linear infinite;
  }
  .tone-warn .fill,
  .tone-warn .slide {
    background: var(--sc-warn);
  }
  .pop {
    position: absolute;
    z-index: 5;
    top: calc(100% + 4px);
    left: var(--sc-s-3);
    right: var(--sc-s-3);
    max-height: 320px;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    box-shadow: var(--sc-shadow-2);
    line-height: var(--sc-lh-body);
  }
  .pop pre {
    margin: 0;
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    color: var(--sc-ink);
    user-select: text;
  }
  .popact {
    display: flex;
    justify-content: flex-end;
  }
</style>
