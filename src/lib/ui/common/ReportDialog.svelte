<!-- "Report a problem" (state/reportProblem.svelte.ts; docs/contracts/report-problem.md): What happened, Include session
     log, a preview of the log as it is copied or sent (editable), Copy report and, with a report address configured,
     Send report. Opened from the Ctrl K catalog, Settings › About and the start page. Esc or the close button close it
     (not the scrim: the text would be lost). -->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { DESCRIPTION_MAX, REPORT_TEXT as T } from '../../reportProblem';
  import { reportProblem as r, type SendState } from '../../state/reportProblem.svelte';
  import Icon from '../Icon.svelte';

  const STATUS: Partial<Record<SendState, string>> = {
    waiting: T.waiting,
    sent: T.sent,
    opened: T.opened,
    blocked: T.blocked,
    timeout: T.timeout,
    failed: T.failed,
    cooldown: T.cooldown,
  };
  const bad = $derived(r.send === 'blocked' || r.send === 'timeout' || r.send === 'failed' || r.send === 'cooldown');
  const status = $derived(STATUS[r.send] ?? (r.address && !r.longEnough ? T.short : ''));

  let input = $state<HTMLTextAreaElement | null>(null);
  // the description takes focus; closing gives it back to where it was
  $effect(() => {
    if (!r.open) return;
    const back = untrack(() => document.activeElement as HTMLElement | null);
    void tick().then(() => untrack(() => input)?.focus());
    return () => back?.focus?.();
  });

  function winKey(e: KeyboardEvent) {
    if (r.open && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      r.close();
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

{#if r.open}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-report-dlg-title" tabindex="-1" data-report-dialog>
      <div class="head">
        <h2 id="sc-report-dlg-title">{T.title}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label={T.close} title="{T.close} · Esc" onclick={() => r.close()}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <div class="body">
        <label class="what">
          <span>{T.what}</span>
          <textarea bind:this={input} bind:value={r.description} data-sc="field" name="report-description" rows="4" maxlength={DESCRIPTION_MAX} required placeholder={T.placeholder}></textarea>
        </label>
        {#if r.redacted}<p class="note" data-report-redacted>{T.secretsCut}</p>{/if}
        <label class="check"><input type="checkbox" name="report-include-log" bind:checked={r.includeLog} />{T.include}</label>
        <details>
          <summary>{T.preview}</summary>
          <p class="note">{T.warn}</p>
          {#if !r.ready}
            <p class="note" role="status">{T.loading}</p>
          {:else}
            {#if r.title}<p class="note" data-report-title>{T.titleLine(r.title)}</p>{/if}
            <textarea class="log" data-sc="field" name="report-log" rows="12" aria-label={T.logLabel} spellcheck="false" value={r.log} oninput={(e) => r.edit(e.currentTarget.value)}></textarea>
            {#if r.cut}<p class="note" data-report-cut>{T.cut}</p>{/if}
            {#if r.address}<p class="note" data-report-app>{T.alsoSent(r.app)}</p>{/if}
          {/if}
        </details>
      </div>
      <div class="foot">
        <p class="status" class:bad role="status">{status}</p>
        <button type="button" class="btn" data-sc={r.address ? 'btn-secondary' : 'btn-primary'} data-report-copy disabled={!r.ready} onclick={() => r.copy()}>{T.copy}</button>
        {#if r.address}
          <button type="button" class="btn" data-sc="btn-primary" data-report-send disabled={!r.canSend} onclick={() => r.submit()}>{T.send}</button>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 64px;
    box-sizing: border-box;
    background: var(--sc-scrim);
    cursor: default;
    text-align: left;
    white-space: normal;
  }
  .dlg {
    width: 640px;
    max-width: calc(100% - 32px);
    max-height: calc(100vh - 128px);
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    outline: none;
    color: var(--sc-ink);
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  h2 {
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding: var(--sc-s-4);
  }
  .what {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    font-weight: var(--sc-fw-medium);
  }
  textarea {
    width: 100%;
    box-sizing: border-box;
    padding: var(--sc-s-2);
    border: 1px solid var(--sc-field);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    color: var(--sc-ink);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-regular);
    line-height: var(--sc-lh-body);
    resize: vertical;
  }
  textarea::placeholder {
    color: var(--sc-faint);
  }
  textarea.log {
    margin-top: var(--sc-s-2);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-code);
    color: var(--sc-ink-2);
  }
  .check {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    cursor: pointer;
  }
  .check input {
    margin: 0;
  }
  summary {
    cursor: pointer;
    font-weight: var(--sc-fw-medium);
  }
  .note {
    margin: var(--sc-s-1) 0 0;
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    color: var(--sc-muted);
    overflow-wrap: anywhere;
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
  }
  .status {
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    color: var(--sc-muted);
  }
  .status.bad {
    color: var(--sc-warn-ink);
  }
</style>
