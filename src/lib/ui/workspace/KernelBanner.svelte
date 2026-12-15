<!-- The banner at the top of the main area when this tab lost its kernel (design spec 2026-12-15): "This kernel moved
     to another tab" with Take it back (primary; asks the same confirm the other way) and Start new kernel, or the kernel
     was shut down (from another tab, culled after the server's idle time, or here) with Start new kernel. The content
     under it dims and takes no input meanwhile (Workspace.svelte). State: state/kernels.svelte.ts. -->
<script lang="ts">
  import { kernels } from '../../state/kernels.svelte';
  import { KERNELS_TEXT as T } from '../../state/kernelsText';
  import Icon from '../Icon.svelte';

  const b = $derived(kernels.banner);
  const busy = $derived(!!kernels.acting);
</script>

{#if b}
  <div class="banner" role="alert" data-kernel-banner>
    <Icon name="circle-x" size={16} style="color:var(--sc-danger);flex:0 0 auto" />
    <div class="lines">
      <strong>{b.title}</strong>
      {#if b.line}<span class="sub">{b.line}</span>{/if}
    </div>
    {#if b.takeBack}
      <button type="button" class="btn" data-sc="btn-primary" disabled={busy} onclick={() => kernels.takeBack()}>{T.takeBack}</button>
    {/if}
    <button type="button" class="btn" data-sc={b.takeBack ? 'btn-secondary' : 'btn-primary'} disabled={busy} onclick={() => void kernels.startNew()}>
      {#if kernels.acting === 'new'}<Icon name="loader-circle" size={14} spin />{/if}{T.startNew}</button
    >
  </div>
{/if}

<style>
  .banner {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-4);
    background: var(--sc-danger-soft);
    border-bottom: 1px solid var(--sc-danger-line);
    color: var(--sc-danger-ink);
    font-size: var(--sc-fs-md);
  }
  .lines {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  strong {
    font-weight: var(--sc-fw-semibold);
  }
  .sub {
    font-size: var(--sc-fs-sm);
  }
</style>
