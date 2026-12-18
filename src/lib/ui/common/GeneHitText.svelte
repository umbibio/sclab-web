<!-- A gene in a search dropdown (docs/contracts/gene-names.md §1): line 1 the symbol in ink, then the id in monospace,
     muted ("SAG1  TGME49_233460"); no symbol: the id in monospace ink (and the other id, muted). Line 2 the description,
     muted, one line, truncated, the full text in a tooltip; none: a single line. The matched characters are bold in
     whichever field matched. Goes inside the row's button. -->
<script lang="ts">
  import { geneRows, hitParts, type GeneHit } from '../../state/geneLabels';

  let { hit }: { hit: GeneHit } = $props();

  const r = $derived(geneRows(hit));
  const m = (field: GeneHit['field']) => (hit.field === field && hit.at >= 0 ? hit : null);
  /** which field each text is */
  const mainF = $derived<GeneHit['field']>(hit.symbol ? 'symbol' : 'id');
  const subF = $derived<GeneHit['field']>(hit.symbol ? 'id' : 'alt');
</script>

{#snippet marked(text: string, field: GeneHit['field'])}{@const p = hitParts(text, m(field))}{p[0]}{#if p[1]}<b>{p[1]}</b>{/if}{p[2]}{/snippet}

<span class="gh">
  <span class="l1">
    <span class="main" class:mono={r.mainMono}>{@render marked(r.main, mainF)}</span>
    {#if r.sub}<span class="sub mono">{@render marked(r.sub, subF)}</span>{/if}
  </span>
  {#if r.desc}<span class="desc" title={r.desc}>{@render marked(r.desc, 'desc')}</span>{/if}
</span>

<style>
  .gh {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1 1 auto;
    padding: 2px 0;
  }
  .l1 {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-3);
    min-width: 0;
  }
  .main {
    font-weight: var(--sc-fw-regular);
    color: var(--sc-ink);
    white-space: nowrap;
  }
  .mono {
    font-family: var(--sc-font-mono);
  }
  .sub {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .desc {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  b {
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
  }
</style>
