<!-- "Open in sclab ↗" (layouts/specs/viewer-first-slice.md §4): a link to the full app, its address built at the click.
     Nothing when the build has no app address. A signed address: the top bar's button is off; elsewhere it isn't
     offered. `link`: the words inside a sentence ("Open in sclab"). -->
<script lang="ts">
  import { results } from '../../state/results.svelte';
  import { analyze } from '../../viewer/analyze.svelte';
  import { viewerMode } from '../../viewer/mode';
  import { viewer, VIEWER_TEXT as T } from '../../viewer/viewer.svelte';

  let { kind = 'button' }: { kind?: 'top' | 'button' | 'link' } = $props();

  const href = $derived(viewer.appHref());
  const temporary = $derived(analyze.scores.length > 0 || results.list.some((r) => r.temporary));
  const tip = $derived(temporary ? T.openInAppTemp : T.openInAppTip);

  /** The address as it is now (the view in front, the picks). */
  function aim(e: Event) {
    const now = viewer.appHref();
    if (now) (e.currentTarget as HTMLAnchorElement).href = now;
  }
</script>

{#if href}
  <a
    class={kind === 'link' ? 'inline' : 'btn btn-sm act'}
    data-sc={kind === 'link' ? 'link' : 'btn-primary'}
    data-open-app={kind}
    {href}
    target="_blank"
    rel="noopener noreferrer"
    title={tip}
    onclick={aim}
    onauxclick={aim}
    oncontextmenu={aim}
    onpointerdown={aim}>{kind === 'link' ? T.openInAppTail : T.openInApp}</a
  >
{:else if kind === 'top' && viewer.appUrl && viewerMode.signed}
  <!-- off, but in the Tab order so that its reason can be read -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <span class="btn btn-sm act off" role="link" tabindex="0" aria-disabled="true" title={T.openInAppSigned} aria-label="{T.openInApp} · {T.openInAppSigned}" data-open-app="off">{T.openInApp}</span>
{/if}

<style>
  .act {
    display: inline-flex;
    align-items: center;
    text-decoration: none;
    white-space: nowrap;
  }
  .off {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .inline {
    color: var(--sc-link);
  }
</style>
