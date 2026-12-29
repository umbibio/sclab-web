<!-- The PCA view's subset bar (docs/contracts/pca-tools.md): the field ("1–5, 7", the same value as the list's
     checkboxes), "6 of 30", Save subset, its errors and "Not applied", then the saved subsets. -->
<script lang="ts">
  import { PCA_TEXT } from '../../pcs';
  import { pcaViews, pcSubsets, writeLock } from '../../state/pcaView.svelte';
  import PcSubsets from './PcSubsets.svelte';

  const parsed = $derived(pcaViews.parsed);
  const lock = $derived(writeLock());
  const stale = $derived(pcSubsets().some((s) => s.stale));
</script>

<div class="bar">
  <label class="row">
    <span class="lbl">{PCA_TEXT.subset}</span>
    <input
      class="field sc-num"
      class:bad={!!parsed.error}
      data-sc="field"
      type="text"
      name="pc-subset"
      spellcheck="false"
      autocomplete="off"
      placeholder={PCA_TEXT.placeholder}
      aria-invalid={!!parsed.error}
      value={pcaViews.text}
      oninput={(e) => pcaViews.setText(e.currentTarget.value)}
      onkeydown={(e) => e.key === 'Enter' && void pcaViews.save()}
    />
    <span class="count sc-num">{parsed.pcs.length ? PCA_TEXT.of(parsed.pcs.length, pcaViews.n) : PCA_TEXT.none}</span>
    <button
      type="button"
      class="btn btn-sm"
      data-sc="btn-secondary"
      disabled={!!lock || !!parsed.error || !parsed.pcs.length}
      title={lock || undefined}
      onclick={() => void pcaViews.save()}>{PCA_TEXT.save}</button
    >
  </label>
  {#if parsed.error}<p class="err" role="alert">{parsed.error}</p>{/if}
  {#if pcaViews.notApplied && !parsed.error}<p class="muted">{PCA_TEXT.notApplied}</p>{/if}
  {#if stale}<p class="warn">{PCA_TEXT.older}</p>{/if}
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
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .lbl {
    flex: 0 0 auto;
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
  }
  .field {
    flex: 1 1 96px;
    width: auto;
    height: var(--sc-h-sm);
  }
  .bad {
    border-color: var(--sc-warn);
  }
  .count {
    flex: 0 0 auto;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  p {
    margin: 0;
    font-size: var(--sc-fs-sm);
  }
  .err,
  .warn {
    color: var(--sc-warn-ink);
  }
  .muted {
    color: var(--sc-muted);
  }
</style>
