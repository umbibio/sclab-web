<!-- The viewer's top bar (url-args-viewer-ui.md §3): the dataset's name (a switcher when the deploy has several; each is
     a page of its own), and on the right the short citation as a link (its DOI), About, the theme. The viewer tier
     (SPEC §3.1, §3.4, §3.10) adds "Data from <host>", Python's status while it starts or after it failed (a ring and
     "Starting Python · 40%"; "Python didn't start" and Retry, the error's first line in the tooltip), and while an
     analysis runs the job chip ("DE · 1:23") in its place. -->
<script lang="ts">
  import { doiUrl } from '../../viewer/config';
  import { viewer, VIEWER_TEXT as T } from '../../viewer/viewer.svelte';
  import { theme } from '../../theme/theme.svelte';
  import { THEMES } from '../../theme/themes';
  import Logo from '../common/Logo.svelte';
  import Icon from '../Icon.svelte';
  import OpenInApp from './OpenInApp.svelte';
  import { python } from '../../viewer/python.svelte';
  import { analyze } from '../../viewer/analyze.svelte';

  const ds = $derived(viewer.ds);
  const many = $derived(viewer.datasets.length > 1);
  let themeOpen = $state(false);

  function docDown(e: PointerEvent) {
    if (themeOpen && !(e.target as Element | null)?.closest?.('[data-theme-menu]')) themeOpen = false;
  }
  function pick(id: string) {
    theme.set(id);
    themeOpen = false;
  }
</script>

<svelte:document onpointerdown={docDown} />

<header class="top" data-viewer-top>
  <Logo />
  {#if ds}
    {#if many}
      <select class="field ds" data-sc="field" name="viewer-dataset" aria-label={T.dataset} value={ds.id} onchange={(e) => viewer.switchTo(e.currentTarget.value)}>
        {#each viewer.datasets as d (d.id)}<option value={d.id}>{d.title}</option>{/each}
      </select>
    {:else}
      <strong class="name" title={ds.title}>{ds.title}</strong>
    {/if}
  {/if}
  <span class="grow" aria-hidden="true"></span>
  {#if viewer.src}<span class="from" title={viewer.src.url} data-data-from>{T.dataFrom(viewer.src.host)}</span>{/if}
  {#if analyze.running}
    <span class="status" data-job-chip>{T.jobChip(analyze.running.kind, analyze.secs)}</span>
  {:else if python.lazyOn && python.starting}
    <span class="status" role="status" data-py-status="starting">
      <svg class="ring" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
        <circle cx="7" cy="7" r="5.5" class="track" />
        <circle cx="7" cy="7" r="5.5" class="bar" stroke-dasharray="{(34.56 * python.pct) / 100} 34.56" transform="rotate(-90 7 7)" />
      </svg>
      {T.startingPct(python.pct)}
    </span>
  {:else if python.failed}
    <span class="status failed" role="status" title={python.error} data-py-status="failed">
      {T.pyFailed}
      <button type="button" class="link" data-sc="link" data-py-retry onclick={() => void python.retry().catch(() => {})}>{T.retry}</button>
    </span>
  {/if}
  {#if ds}
    {#if ds.citation.short && ds.citation.doi}
      <a class="cite" href={doiUrl(ds.citation.doi)} target="_blank" rel="noopener noreferrer" data-short-cite>{ds.citation.short}</a>
    {:else if ds.citation.short}
      <span class="cite" data-short-cite>{ds.citation.short}</span>
    {/if}
    <OpenInApp kind="top" />
  {/if}
  <button type="button" class="link" data-sc="link" data-about onclick={() => (viewer.aboutOpen = true)}>{T.about}</button>
  <span class="themewrap" data-theme-menu>
    <button type="button" data-sc="btn-icon" class="icon-btn" aria-label={T.theme} title={T.theme} aria-haspopup="menu" aria-expanded={themeOpen} onclick={() => (themeOpen = !themeOpen)}>
      <Icon name="palette" size={16} />
    </button>
    {#if themeOpen}
      <div class="menu" role="menu" aria-label={T.theme}>
        {#each THEMES as t (t.id)}
          <button type="button" data-sc="row" role="menuitemradio" aria-checked={theme.id === t.id} class="item" class:on={theme.id === t.id} onclick={() => pick(t.id)}>{t.name}</button>
        {/each}
      </div>
    {/if}
  </span>
</header>

<style>
  .top {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 0 var(--sc-s-4);
    min-height: 56px;
    padding: var(--sc-s-2) var(--sc-s-4);
    background: var(--sc-top-bg);
    border-bottom: 1px solid var(--sc-top-edge, var(--sc-top-line));
    color: var(--sc-top-ink);
    line-height: var(--sc-lh-snug);
  }
  .grow {
    flex: 1 1 auto;
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: var(--sc-fw-semibold);
  }
  .ds {
    max-width: 360px;
    height: var(--sc-h-md);
  }
  .cite,
  .link {
    color: var(--sc-top-link, var(--sc-link));
    font-size: var(--sc-fs-md);
    white-space: nowrap;
  }
  span.cite {
    color: var(--sc-top-ink-2);
  }
  .link {
    padding: 0;
    border: 0;
    background: none;
    font-family: inherit;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .icon-btn {
    color: var(--sc-top-ink);
  }
  .themewrap {
    position: relative;
  }
  .menu {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 50;
    min-width: 200px;
    max-height: 60vh;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-1) 0;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    box-shadow: var(--sc-shadow-2);
  }
  .item {
    display: block;
    width: 100%;
    padding: var(--sc-s-2) var(--sc-s-3);
    border: 0;
    background: none;
    text-align: left;
    color: var(--sc-ink);
    font: inherit;
    font-size: var(--sc-fs-md);
    cursor: pointer;
  }
  .item:hover,
  .item.on {
    background: var(--sc-surface-2);
  }
  .from,
  .status {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1-5);
    color: var(--sc-top-ink-2);
    font-size: var(--sc-fs-md);
    white-space: nowrap;
  }
  .status.failed {
    color: var(--sc-top-ink);
  }
  .ring circle {
    fill: none;
    stroke-width: 2;
  }
  .ring .track {
    stroke: var(--sc-top-line);
  }
  .ring .bar {
    stroke: var(--sc-top-ink-2);
  }
</style>
