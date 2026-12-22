<!-- The line of the browser's stored datasets (the "In this browser" heading, Settings → Storage): "3 datasets · 2.1 GB
     of 290 GB", then "kept by the browser", or "the browser may clear these when space runs low" with "Keep them" (asks
     for persistent storage). State: state/browserCopies.svelte.ts. -->
<script lang="ts">
  import { browserCopies as bc } from '../../state/browserCopies.svelte';
  import { BROWSER_TEXT as T } from '../../storage/copies';
</script>

{#if bc.data}
  <span class="usage" data-browser-usage>
    <span>{bc.usage}</span>
    {#if bc.data.persisted === true}
      <span title={T.keptTip} data-browser-kept>{' · '}{T.kept}</span>
    {:else if bc.data.persisted === false}
      <span class="muted">{' · '}{T.atRisk}</span>
      <button type="button" class="link" data-sc="link" data-browser-keep onclick={() => void bc.keep()}>{T.keep}</button>
    {/if}
  </span>
{/if}

<style>
  .usage {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
    font-variant-numeric: tabular-nums;
  }
  .muted {
    color: var(--sc-muted);
  }
  .link {
    margin-left: var(--sc-s-1);
    min-height: 24px;
    padding: 0 var(--sc-s-1);
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font: inherit;
    cursor: pointer;
  }
  .link:hover {
    color: var(--sc-link-hover);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
</style>
