<!-- A markdown view (docs/contracts/sclab-dev76-ui.md §3): prose up to 72 characters wide, no raw HTML (./markdown.ts
     makes every tag itself), links open in a new tab. -->
<script lang="ts">
  import { renderMarkdown } from './markdown';

  let { text }: { text: string } = $props();

  const html = $derived(renderMarkdown(text));
</script>

<!-- eslint-disable-next-line svelte/no-at-html-tags -- renderMarkdown escapes the text and strips raw HTML -->
<div class="md">{@html html}</div>

<style>
  .md {
    max-width: 72ch;
    padding: 0 var(--sc-s-4);
    font-size: var(--sc-fs-md);
    line-height: 1.5;
    color: var(--sc-ink);
    overflow-wrap: anywhere;
  }
  .md :global(:first-child) {
    margin-top: 0;
  }
  .md :global(:last-child) {
    margin-bottom: 0;
  }
  .md :global(p),
  .md :global(ul),
  .md :global(ol),
  .md :global(pre),
  .md :global(blockquote) {
    margin: 0 0 var(--sc-s-2);
  }
  .md :global(ul),
  .md :global(ol) {
    padding-left: var(--sc-s-5, 20px);
  }
  .md :global(h1),
  .md :global(h2),
  .md :global(h3),
  .md :global(h4),
  .md :global(h5),
  .md :global(h6) {
    margin: var(--sc-s-3) 0 var(--sc-s-1);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
  }
  .md :global(h1),
  .md :global(h2) {
    font-size: var(--sc-fs-lg, var(--sc-fs-md));
  }
  .md :global(code) {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
  }
  .md :global(pre) {
    padding: var(--sc-s-2);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface-sunk);
    overflow: auto;
    scrollbar-gutter: stable;
  }
  .md :global(blockquote) {
    padding-left: var(--sc-s-3);
    border-left: 2px solid var(--sc-line);
    color: var(--sc-ink-2);
  }
  .md :global(hr) {
    border: 0;
    border-top: 1px solid var(--sc-line-soft);
    margin: var(--sc-s-3) 0;
  }
  .md :global(a) {
    color: var(--sc-link);
  }
  .md :global(a:hover) {
    color: var(--sc-link-hover);
  }
</style>
