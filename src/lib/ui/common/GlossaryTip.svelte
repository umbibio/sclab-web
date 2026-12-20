<!-- The glossary tooltip (state/glossary.svelte.ts): "HVG · highly variable genes" and, muted, the term's one-line
     meaning; under its term or control (above it near the bottom of the window). Mounted once, at the root. -->
<script lang="ts">
  import { glossaryLine } from '../../glossary';
  import { glossaryTip, TIP_ID } from '../../state/glossary.svelte';

  const GAP = 6;
  const H = 56;
  const s = $derived(glossaryTip.shown);
  const below = $derived(!s || typeof window === 'undefined' || s.at.bottom + GAP + H <= window.innerHeight);
  /** below: its top under the anchor; above: its bottom over the anchor */
  const pos = $derived(!s ? '' : below ? `top:${s.at.bottom + GAP}px` : `bottom:${window.innerHeight - s.at.top + GAP}px`);
  const left = $derived(s ? Math.max(8, Math.min(s.at.left, (typeof window === 'undefined' ? 1e9 : window.innerWidth) - 288)) : 0);

  // window, bubble phase: after every other handler, so an Escape they took (a menu, a dialog, a drag) stays theirs
  const key = (e: KeyboardEvent) => glossaryTip.onEscape(e);
</script>

<svelte:window onkeydown={key} onscrollcapture={() => glossaryTip.shown && glossaryTip.hide()} />

{#if s}
  <div id={TIP_ID} class="gtip" role="tooltip" style="{pos};left:{left}px">
    <span class="line">{glossaryLine(s.entry)}</span>
    {#if s.entry.meaning}<span class="meaning">{s.entry.meaning}</span>{/if}
  </div>
{/if}

<style>
  .gtip {
    position: fixed;
    z-index: 70;
    box-sizing: border-box;
    max-width: 280px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--sc-s-1) var(--sc-s-2);
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    box-shadow: var(--sc-shadow-2);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-ink);
    pointer-events: none;
  }
  .line {
    font-weight: var(--sc-fw-medium);
  }
  .meaning {
    color: var(--sc-muted);
  }
</style>
