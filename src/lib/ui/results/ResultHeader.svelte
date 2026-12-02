<!-- Header block of a result view (ResultView.dc.html): kind icon, name, time, icon actions (Open in History & tables in the
     inspector, Export contrast (CSV), Code, Delete with a confirm) and a one-line parameter summary. -->
<script lang="ts">
  import type { ResultInfo } from '../../backend';
  import { kindOf } from '../../state/resultKinds';
  import { results } from '../../state/results.svelte';
  import { steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import Icon from '../Icon.svelte';

  let { info, size }: { info: ResultInfo; size: 'compact' | 'full' } = $props();

  const kind = $derived(kindOf(info));
  const full = $derived(size === 'full');
  const created = $derived(results.created(info));
  const exporting = $derived(results.exporting === info.key);
  const busy = $derived(steps.busy);
  const noDelete = $derived(ui.viewOnly ? 'View only' : busy ? 'Step running' : '');

  let confirming = $state(false);

  function openFull() {
    results.pick(info.key);
    ui.closePeek();
    ui.goto('data');
    ui.secTab = 'results';
  }

  async function del() {
    confirming = false;
    await results.remove(info);
  }

  function docDown(e: PointerEvent) {
    if (confirming && !(e.target as HTMLElement | null)?.closest?.('[data-del]')) confirming = false;
  }
  function docKey(e: KeyboardEvent) {
    if (confirming && e.key === 'Escape') {
      e.stopPropagation();
      confirming = false;
    }
  }
</script>

<svelte:document onpointerdown={docDown} onkeydown={docKey} />

<header class="head" class:full>
  <div class="line">
    <Icon name={kind.icon} size={16} style="color:var(--sc-ink-2)" />
    <h3 title={info.name}>{info.name}</h3>
    {#if created}<span class="time">{created}</span>{/if}
    <span class="grow" aria-hidden="true"></span>
    {#if !full}
      <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Open in History & tables" title="Open in History & tables" onclick={openFull}>
        <Icon name="history" size={16} />
      </button>
    {/if}
    <button
      type="button"
      data-sc="btn-icon"
      class="icon-btn"
      aria-label="Export contrast (CSV)"
      title={busy ? 'Step running' : 'Export contrast (CSV)'}
      disabled={busy || !!results.exporting}
      aria-busy={exporting}
      onclick={() => results.exportCsv(info)}
    >
      <Icon name="download" size={16} />
    </button>
    <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Code" title="Copy code" onclick={() => results.copyCode(info)}>
      <Icon name="code" size={16} />
    </button>
    <span class="delwrap" data-del="1">
      <button
        type="button"
        data-sc="btn-icon"
        class="icon-btn"
        aria-label="Delete"
        aria-haspopup="dialog"
        aria-expanded={confirming}
        title={noDelete || 'Delete'}
        disabled={!!noDelete}
        onclick={() => (confirming = !confirming)}
      >
        <Icon name="trash-2" size={16} />
      </button>
      {#if confirming}
        <div class="confirm" role="alertdialog" aria-label="Delete {info.name}">
          <strong>Delete {info.name}?</strong>
          <span class="cap">Removes adata.uns["{info.key}"]</span>
          <div class="act">
            <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (confirming = false)}>Cancel</button>
            <button type="button" class="btn" data-sc="btn-danger" onclick={del}>Delete</button>
          </div>
        </div>
      {/if}
    </span>
  </div>
  <p class="summary" title={kind.summary(info)}>{kind.summary(info)}</p>
</header>

<style>
  .head {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    padding: var(--sc-s-2) var(--sc-s-1) var(--sc-s-2) var(--sc-s-3);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .head.full {
    padding: var(--sc-s-3) var(--sc-s-4) var(--sc-s-2);
  }
  .line {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-width: 0;
  }
  h3 {
    flex: 0 1 auto;
    min-width: 0;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .full h3 {
    font-size: var(--sc-fs-lg);
  }
  .time {
    flex: 0 0 auto;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    white-space: nowrap;
  }
  .grow {
    flex: 1 1 auto;
  }
  .summary {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-ink-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    padding-right: var(--sc-s-2);
  }
  .full .summary {
    padding-right: 0;
  }
  .delwrap {
    position: relative;
    display: flex;
  }
  .confirm {
    position: absolute;
    z-index: 30;
    top: calc(100% + var(--sc-s-1));
    right: 0;
    width: 300px;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    padding: var(--sc-s-3) var(--sc-s-4);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
  }
  .confirm strong {
    font-weight: var(--sc-fw-semibold);
    overflow-wrap: anywhere;
  }
  .confirm .cap {
    font-family: var(--sc-font-mono);
    overflow-wrap: anywhere;
  }
  .act {
    display: flex;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    margin-top: var(--sc-s-2);
  }
  .icon-btn:disabled {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
</style>
