<!-- A page shown instead of the app (src/main.ts): inside a frame it may not run in (viewer/frameGuard.ts), with the
     link "Open in its own tab" to this address; or a viewer.json it can't read (no link). Nothing else loads (no Python,
     no data). -->
<script lang="ts">
  import { VIEWER_TEXT as T } from '../../viewer/text';

  let { text, href = '' }: { text: string; href?: string } = $props();
</script>

<main class="blocked" data-page-notice>
  <p>{text}</p>
  {#if href}<a {href} target="_blank" rel="noopener noreferrer">{T.ownTab}</a>{/if}
</main>

<style>
  .blocked {
    height: 100vh;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-4);
    box-sizing: border-box;
    background: var(--sc-surface);
    color: var(--sc-ink);
    font-size: var(--sc-fs-md);
    text-align: center;
  }
  p {
    margin: 0;
    color: var(--sc-muted);
  }
  a {
    color: var(--sc-link);
  }
</style>
