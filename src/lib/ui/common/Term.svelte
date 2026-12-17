<!-- A glossary term in a label, heading or message (docs/contracts/feedback-2026-12-17-ui.md 1c): at its first
     appearance in the panel (GlossaryScope) a dotted underline, keyboard-focusable, the tooltip after 500 ms of hover
     or at once on focus, gone shortly after the pointer leaves ("HVG · highly variable genes" + the muted meaning); later appearances, and terms outside a
     panel's scope, are plain text. -->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { GlossaryEntry } from '../../glossary';
  import { anchorOf, currentScope, glossaryTip, TIP_ID } from '../../state/glossary.svelte';

  let { entry, text }: { entry: GlossaryEntry; text: string } = $props();

  const owner = {};
  const scope = currentScope();
  // claimed once, at init: the first Term of a term in the panel (in document order) keeps it until it goes away
  // svelte-ignore state_referenced_locally
  const term = entry.term;
  const claim = scope ? scope.claim(term, owner) : null;
  const first = claim !== null;
  onDestroy(() => {
    if (claim !== null) scope?.release(claim, owner);
    glossaryTip.drop(owner);
  });

  let el = $state<HTMLElement>();
  const shown = $derived(glossaryTip.isShown(owner));

  function key(e: KeyboardEvent) {
    if (e.key === 'Escape' && shown) {
      e.stopPropagation();
      glossaryTip.drop(owner);
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
{#if first}<span
    bind:this={el}
    class="term"
    role="term"
    tabindex="0"
    data-term={term}
    aria-describedby={shown ? TIP_ID : undefined}
    onpointerenter={() => el && glossaryTip.hover(owner, entry, () => anchorOf(el!), el)}
    onpointerleave={() => glossaryTip.leave(owner)}
    onfocus={() => el && glossaryTip.focus(owner, entry, anchorOf(el), el)}
    onblur={() => glossaryTip.drop(owner)}
    onkeydown={key}>{text}</span
  >{:else}{text}{/if}

<style>
  .term {
    text-decoration: underline dotted;
    text-decoration-color: var(--sc-muted);
    text-underline-offset: 3px;
    text-decoration-thickness: 1px;
    cursor: help;
    border-radius: 2px;
  }
  .term:focus-visible {
    outline: 2px solid var(--sc-focus);
    outline-offset: 1px;
  }
</style>
