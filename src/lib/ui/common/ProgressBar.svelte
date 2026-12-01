<!-- 4 px progress bar: run 9 fill on the gray 4 track. Without `pct` it sweeps (no percentage available). -->
<script lang="ts">
  let { pct, label }: { pct?: number; label: string } = $props();
</script>

{#if pct !== undefined}
  <div class="track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
    <div class="fill" style="width:{Math.max(0, Math.min(100, pct))}%"></div>
  </div>
{:else}
  <div class="track" role="progressbar" aria-label="{label}, no percentage available">
    <div class="fill sweep"></div>
  </div>
{/if}

<style>
  .track {
    height: 4px;
    border-radius: 2px;
    overflow: hidden;
    background: var(--sc-run-track);
  }
  .fill {
    height: 4px;
    border-radius: 2px;
    background: var(--sc-run);
  }
  .sweep {
    width: 30%;
    animation: sc-sweep var(--sc-dur-sweep) linear infinite;
  }
</style>
