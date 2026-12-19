<!-- Packages over the Open dialog (docs/contracts/packages-memory.md §1): the same list as Settings › Packages
     (PackagesList), so the Open dialog stays where it is. Escape or the close button closes it (not while the server
     install confirm is open over it). -->
<script lang="ts">
  import { packages } from '../../state/packages.svelte';
  import Icon from '../Icon.svelte';
  import PackagesList from './PackagesList.svelte';

  let { onclose }: { onclose: () => void } = $props();

  let dlg = $state<HTMLDivElement | null>(null);
  $effect(() => dlg?.focus());

  function winKey(e: KeyboardEvent) {
    if (e.key !== 'Escape' || packages.ask) return;
    e.preventDefault();
    e.stopPropagation();
    onclose();
  }
</script>

<svelte:window onkeydown={winKey} />

<div class="scrim">
  <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-pk-dlg-title" tabindex="-1" bind:this={dlg}>
    <div class="head">
      <h2 id="sc-pk-dlg-title">Packages</h2>
      <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={onclose}>
        <Icon name="x" size={16} />
      </button>
    </div>
    <div class="body"><PackagesList /></div>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 59;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 72px;
    box-sizing: border-box;
    background: var(--sc-scrim);
    text-align: left;
  }
  .dlg {
    width: 760px;
    max-width: calc(100% - 32px);
    max-height: calc(100% - 120px);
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
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .body {
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-4);
  }
</style>
