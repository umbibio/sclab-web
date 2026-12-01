<!-- The compact boot strip (Boot.dc.html "Compact form", Picker.dc.html "Browser runtime"):
     status icon, title, measure, optional action; detail line; progress bar. Tinted by tone. -->
<script lang="ts">
  import ProgressBar from '../common/ProgressBar.svelte';
  import StatusIcon from '../common/StatusIcon.svelte';
  import type { StripModel } from './bootModel';

  let { m }: { m: StripModel } = $props();
</script>

<div class="strip {m.tone}" role="status">
  <div class="head">
    <span class="ico"><StatusIcon st={m.shape} /></span>
    <div class="titles">
      <strong>{m.title}</strong>
      {#if m.measure}<span class="measure">{m.measure}</span>{/if}
    </div>
    {#if m.action}
      <button type="button" class="btn" data-sc="btn-secondary" onclick={m.action.run}>{m.action.label}</button>
    {/if}
  </div>
  {#if m.detail}<span class="detail">{m.detail}</span>{/if}
  {#if m.bar === 'det'}
    <ProgressBar pct={m.pct ?? 0} label={m.title} />
  {:else if m.bar === 'ind'}
    <ProgressBar label={m.title} />
  {/if}
</div>

<style>
  .strip {
    border-radius: var(--sc-r-md);
    padding: var(--sc-s-3);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .run {
    background: var(--sc-run-soft);
  }
  .fail {
    background: var(--sc-danger-soft);
  }
  .ok {
    background: var(--sc-ok-soft);
  }
  .skip {
    background: var(--sc-surface-sunk);
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2) var(--sc-s-3);
    flex-wrap: wrap;
  }
  .ico {
    display: flex;
    flex: 0 0 auto;
  }
  .titles {
    flex: 1 1 150px;
    min-width: 0;
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-1) var(--sc-s-3);
    flex-wrap: wrap;
  }
  strong {
    font-weight: var(--sc-fw-semibold);
  }
  .measure {
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
  }
  .detail {
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    color: var(--sc-ink-2);
  }
</style>
