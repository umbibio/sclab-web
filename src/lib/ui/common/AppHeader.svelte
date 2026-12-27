<!-- Header of the boot and picker screens (Boot.dc.html, Picker.dc.html). No label: the logo and the links only (the
     start page's, docs/contracts/start-page.md). -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import Logo from './Logo.svelte';

  let { label = '', children }: { label?: string; children?: Snippet } = $props();
</script>

<header>
  <Logo />
  {#if label}<span class="label">{label}</span>{/if}
  <div class="spacer"></div>
  {@render children?.()}
</header>

<style>
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2) var(--sc-s-4);
    min-height: 56px;
    padding: var(--sc-s-2) var(--sc-s-4);
    background: var(--sc-top-bg);
    color: var(--sc-top-ink);
    border-bottom: 1px solid var(--sc-top-edge, var(--sc-top-line));
  }
  .label {
    color: var(--sc-top-ink-2);
  }
  .spacer {
    flex: 1 1 auto;
  }
  header :global(a),
  header :global(.link) {
    color: var(--sc-top-link, var(--sc-link));
    font-size: var(--sc-fs-md);
  }
  header :global(.link) {
    padding: 0;
    border: 0;
    background: none;
    font-family: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  header :global(.link:hover) {
    color: var(--sc-top-ink, var(--sc-link-hover));
  }
</style>
