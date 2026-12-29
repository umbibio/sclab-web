<!-- The PCA view's subset bar (docs/contracts/pca-tools.md): "PC subset · 6 of 30", the field ("1–5, 7", the same value
     as the list's checkboxes) with Save subset, one line kept for "older PCA", an error or "Not applied" (the first
     that holds), then the saved subsets. -->
<script lang="ts">
  import { PCA_TEXT } from '../../pcs';
  import { pcaViews, pcSubsets, writeLock } from '../../state/pcaView.svelte';
  import PcSubsets from './PcSubsets.svelte';

  const parsed = $derived(pcaViews.parsed);
  const lock = $derived(writeLock());
  const stale = $derived(pcSubsets().some((s) => s.stale));
</script>

<div class="bar">
  <div class="lbl">{PCA_TEXT.subset} · <span class="count sc-num">{parsed.pcs.length ? PCA_TEXT.of(parsed.pcs.length, pcaViews.n) : PCA_TEXT.none}</span></div>
  <div class="row">
    <input
      class="field sc-num"
      class:bad={!!parsed.error}
      data-sc="field"
      type="text"
      name="pc-subset"
      aria-label={PCA_TEXT.subset}
      spellcheck="false"
      autocomplete="off"
      placeholder={PCA_TEXT.placeholder}
      aria-invalid={!!parsed.error}
      value={pcaViews.text}
      oninput={(e) => pcaViews.setText(e.currentTarget.value)}
      onkeydown={(e) => e.key === 'Enter' && void pcaViews.save()}
    />
    <button
      type="button"
      class="btn btn-sm"
      data-sc="btn-secondary"
      disabled={!!lock || !!parsed.error || !parsed.pcs.length}
      title={lock || undefined}
      onclick={() => void pcaViews.save()}>{PCA_TEXT.save}</button
    >
  </div>
  <p class="msg">
    {#if stale}
      <span class="warn" title={PCA_TEXT.older}>{PCA_TEXT.older}</span>
    {:else if parsed.error}
      <span class="err" role="alert">{parsed.error}</span>
    {:else if pcaViews.notApplied}
      <span class="muted">{PCA_TEXT.notApplied}</span>
    {/if}
  </p>
  <PcSubsets />
</div>

<style>
  .bar {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .lbl {
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
  }
  .field {
    flex: 1 1 0;
    min-width: 0;
    width: auto;
    height: var(--sc-h-sm);
  }
  .row button {
    flex: 0 0 auto;
    white-space: nowrap;
  }
  .bad {
    border-color: var(--sc-warn);
  }
  .count {
    color: var(--sc-muted);
  }
  p {
    margin: 0;
    font-size: var(--sc-fs-sm);
  }
  .msg {
    min-height: 1lh;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .err,
  .warn {
    color: var(--sc-warn-ink);
  }
  .muted {
    color: var(--sc-muted);
  }
</style>
