<!-- Workspace notice (LayoutB.dc.html): "UMAP done, 12 s.", "<step> cancelled. Data unchanged.", after Stop. -->
<script lang="ts">
  import { steps } from '../../state/steps.svelte';
  import Icon from '../Icon.svelte';

  const n = $derived(steps.notice);
</script>

{#if n}
  <div class="bar" class:danger={n.tone === 'danger'} role="status">
    {#if n.tone === 'danger'}
      <Icon name="x" size={16} style="color:var(--sc-danger)" />
    {:else}
      <Icon name="info" size={16} style="color:var(--sc-muted)" />
    {/if}
    <span class="text">{n.text}</span>
    <button type="button" class="btn btn-sm" data-sc="btn-ghost" onclick={() => (steps.notice = null)}>Dismiss</button>
  </div>
{/if}

<style>
  .bar {
    flex: 0 0 auto;
    margin: var(--sc-s-3) var(--sc-s-4) 0;
    padding: var(--sc-s-1) var(--sc-s-1) var(--sc-s-1) var(--sc-s-3);
    background: var(--sc-surface-sunk);
    color: var(--sc-ink);
    border-radius: var(--sc-r-md);
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .bar.danger {
    background: var(--sc-danger-soft);
    color: var(--sc-danger-ink);
  }
  .text {
    flex: 1 1 auto;
  }
</style>
