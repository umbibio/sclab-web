<!-- A gene in a search dropdown (docs/contracts/gene-names.md §1): line 1 the symbol in ink, then the id in monospace,
     muted ("SAG1  TGME49_233460"); no symbol: the id in monospace ink (and the other id, muted). Line 2 the description,
     muted, one line, truncated, the full text in a tooltip; none: a single line. The matched characters are bold in
     whichever field matched. Goes inside the row's button. A renamed or ambiguous id (specs gene-aliases.md §4): its mark
     after line 1's last text; line 2 a renamed gene's description (ending " · now <id>"), a hit on the current id bold
     in it; an ambiguous gene has no line 2. The row's accessible name: geneHitName. -->
<script lang="ts">
  import { geneMark, geneRows, hitLine2, hitParts, type GeneHit } from '../../state/geneLabels';
  import GeneIdMark from './GeneIdMark.svelte';

  let { hit }: { hit: GeneHit } = $props();

  const r = $derived(geneRows(hit));
  const m = (field: GeneHit['field']) => (hit.field === field && hit.at >= 0 ? hit : null);
  /** which field each text is */
  const mainF = $derived<GeneHit['field']>(hit.symbol ? 'symbol' : 'id');
  const subF = $derived<GeneHit['field']>(hit.symbol ? 'id' : 'alt');
  const mk = $derived(geneMark(hit));
  const l2 = $derived(hitLine2(hit));
</script>

{#snippet marked(text: string, field: GeneHit['field'])}{@const p = hitParts(text, m(field))}{p[0]}{#if p[1]}<b>{p[1]}</b>{/if}{p[2]}{/snippet}

<span class="gh">
  <span class="l1">
    {#if r.sub}
      <span class="main" class:mono={r.mainMono}>{@render marked(r.main, mainF)}</span>
      <span class="mw"><span class="sub mono">{@render marked(r.sub, subF)}</span><GeneIdMark mark={mk} /></span>
    {:else}
      <span class="mw"><span class="main" class:mono={r.mainMono}>{@render marked(r.main, mainF)}</span><GeneIdMark mark={mk} /></span>
    {/if}
  </span>
  {#if l2.text}{@const p = hitParts(l2.text, l2)}<span class="desc" title={l2.text}>{p[0]}{#if p[1]}<b>{p[1]}</b>{/if}{p[2]}</span>{/if}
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
  .mw {
    display: inline-flex;
    align-items: baseline;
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
