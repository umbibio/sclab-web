<!-- Settings › Troubleshoot (docs/contracts/troubleshoot.md): Clear engine cache (at once, a toast), Reset app state (a
     light confirm), Reset app data (a danger confirm listing what is lost). Also shown in a dialog over the start page
     and Startup details (TroubleshootDialog, `heading` off). State: state/troubleshoot.svelte.ts. -->
<script lang="ts">
  import { runtimeStore } from '../../state/runtimeStore.svelte';
  import { troubleshoot as t } from '../../state/troubleshoot.svelte';
  import { lostLine, lostRows, TROUBLE_TEXT as T } from '../../troubleshoot';
  import { runtime } from '../../state/runtime.svelte';
  import Icon from '../Icon.svelte';

  let { heading = true }: { heading?: boolean } = $props();

  // the engine cache's size: read when this shows, and again when a download ends
  const downloading = $derived(runtimeStore.downloading);
  $effect(() => {
    if (!downloading) void runtimeStore.refresh();
  });
  const engineWhy = $derived(runtimeStore.clearTitle || (runtimeStore.canClear ? '' : runtimeStore.line));

  // the light confirm focuses its action, the danger one Cancel
  let go = $state<HTMLButtonElement | null>(null);
  let no = $state<HTMLButtonElement | null>(null);
  $effect(() => (t.confirm === 'data' ? no : go)?.focus());

  function winKey(e: KeyboardEvent) {
    if (t.confirm && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      t.cancel();
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

<section aria-labelledby={heading ? 'set-trouble' : undefined} data-troubleshoot>
  {#if heading}<h3 id="set-trouble">{T.title}</h3>{/if}

  <div class="act">
    <button
      type="button"
      class="btn btn-sm"
      data-sc={runtimeStore.canClear ? 'btn-secondary' : undefined}
      data-clear-engine
      disabled={!runtimeStore.canClear}
      title={engineWhy || undefined}
      onclick={() => void t.clearEngine()}>{T.clearEngine}</button
    >
    <p class="line">{T.clearEngineLine}{#if runtimeStore.line}{' · '}{runtimeStore.line}{/if}</p>
    {#if runtimeStore.clearTitle}<p class="why">{runtimeStore.clearTitle}</p>{/if}
  </div>

  <div class="act">
    <button type="button" class="btn btn-sm" data-sc="btn-secondary" data-reset-state onclick={() => t.askState()}>{T.resetState}</button>
    <p class="line">{T.resetStateLine}</p>
  </div>

  <div class="act">
    <button
      type="button"
      class="btn btn-sm"
      data-sc={t.dataBlock ? undefined : 'btn-secondary'}
      data-reset-data
      disabled={!!t.dataBlock}
      title={t.dataBlock || undefined}
      onclick={() => void t.askData()}>{T.resetData}</button
    >
    <p class="line">{T.resetDataLine}</p>
    {#if t.dataBlock}<p class="why">{t.dataBlock}</p>{/if}
  </div>
</section>

{#if t.confirm}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-trouble-title" tabindex="-1" data-confirm={t.confirm}>
      <div class="dhead">
        <h2 id="sc-trouble-title">{t.confirm === 'state' ? T.resetStateTitle : T.resetDataTitle}</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" disabled={t.busy} onclick={() => t.cancel()}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <div class="dbody">
        {#if t.confirm === 'state'}
          <p>{T.resetStateConfirm}</p>
          {#each t.stateWarnings as w (w)}<p class="warn">{w}</p>{/each}
        {:else}
          <p>{T.resetDataConfirm}</p>
          {#if !t.stored}
            <p class="mut" role="status">{T.reading}</p>
          {:else}
            <p class="sum" data-lost>{lostLine(t.stored, t.held)}</p>
            <dl>
              {#each lostRows(t.stored) as [name, size] (name)}
                <div class="row"><dt>{name}</dt><dd>{size}</dd></div>
              {/each}
            </dl>
          {/if}
          <p class="mut">{T.alsoLost}</p>
          {#if t.unsavedLine}<p class="warn">{t.unsavedLine}</p>{/if}
          {#if runtime.backend.kind === 'kernel'}<p class="mut">{T.serverKept}</p>{/if}
          {#if t.dataBlock}<p class="warn">{t.dataBlock}</p>{/if}
          {#if t.failed}<p class="err" role="alert">{T.failed}</p>{/if}
        {/if}
      </div>
      <div class="dfoot">
        {#if t.failed}
          <button type="button" class="btn" data-sc="btn-secondary" bind:this={no} onclick={() => t.cancel()}>{T.reload}</button>
          <button type="button" class="btn" data-sc="btn-danger" disabled={t.busy || !!t.dataBlock} onclick={() => void t.resetData()}>{T.retry}</button>
        {:else}
          <button type="button" class="btn" data-sc="btn-secondary" bind:this={no} disabled={t.busy} onclick={() => t.cancel()}>{T.cancel}</button>
          {#if t.confirm === 'state'}
            <button type="button" class="btn" data-sc="btn-primary" bind:this={go} disabled={t.busy} onclick={() => void t.resetState()}>{T.resetState}</button>
          {:else}
            <button type="button" class="btn" data-sc="btn-danger" disabled={t.busy || !t.stored || !!t.dataBlock} onclick={() => void t.resetData()}>{T.resetData}</button>
          {/if}
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-4);
  }
  h3 {
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .act {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sc-s-1);
  }
  p {
    margin: 0;
    line-height: var(--sc-lh-body);
  }
  .line,
  .mut {
    color: var(--sc-muted);
  }
  .why {
    font-size: var(--sc-fs-sm);
    color: var(--sc-warn-ink);
  }
  .warn {
    color: var(--sc-warn-ink);
  }
  .err {
    color: var(--sc-danger-ink);
  }
  .sum {
    font-weight: var(--sc-fw-semibold);
  }
  dl {
    margin: 0;
  }
  .row {
    display: flex;
    justify-content: space-between;
    gap: var(--sc-s-3);
    padding: var(--sc-s-1) 0;
    border-bottom: 1px solid var(--sc-line-soft);
  }
  dt {
    color: var(--sc-ink-2);
  }
  dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
    color: var(--sc-ink);
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 96px;
    box-sizing: border-box;
    background: var(--sc-scrim);
  }
  .dlg {
    width: 440px;
    max-width: calc(100% - 32px);
    max-height: calc(100vh - 128px);
    overflow: auto;
    scrollbar-gutter: stable;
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
  .dhead {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .dhead h2 {
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .dbody {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding: var(--sc-s-4) var(--sc-s-4) 0;
  }
  .dfoot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
  }
</style>
