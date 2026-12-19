<!-- A Results entry's views at full size (docs/contracts/sclab-dev76-ui.md §3; ./registry.ts): its label with the
     plugin muted, a jump list above more than 4 sections, then the sections in order (level 1, a nested group's level
     2 with smaller headings). A lone table fills the pane. -->
<script lang="ts">
  import type { ResultsEntry } from '../../../state/resultViews.svelte';
  import { jumpList, PANE_TEXT, paneSections, viewerOf } from './registry';

  let { entry }: { entry: ResultsEntry } = $props();

  const secs = $derived(paneSections(entry));
  const jumps = $derived(jumpList(secs));
  /** a lone table fills the pane and scrolls on its own */
  const fill = $derived(secs.length === 1 && secs[0].view?.type === 'table');
  const label = $derived([...new Set(entry.views.map((v) => v.label))].join(' · '));
  const plugin = $derived([...new Set(entry.views.map((v) => v.plugin).filter(Boolean))].join(' · '));

  function jump(id: string) {
    document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
</script>

<section class="pane" class:fill aria-label={label} data-views={entry.entry}>
  <header class="top">
    <h3 class="title">{label}{#if plugin}<span class="plugin">{plugin}</span>{/if}</h3>
    {#if jumps.length}
      <nav class="jump" aria-label={PANE_TEXT.jump}>
        {#each jumps as s (s.id)}
          <button type="button" data-sc="link" class="jlink" class:sub={s.level === 2} onclick={() => jump(s.id)}>{s.title}</button>
        {/each}
      </nav>
    {/if}
  </header>
  {#each secs as s (s.id)}
    {@const v = viewerOf(s, fill)}
    <div class="sec l{s.level}" class:fill={fill && !!v} id={s.id} data-level={s.level}>
      {#if s.title && !(secs.length === 1 && s.title === label)}
        {#if s.level === 1}<h4 class="h1">{s.title}</h4>{:else}<h5 class="h2">{s.title}</h5>{/if}
      {/if}
      {#if v}<v.component {...v.props} />{/if}
    </div>
  {/each}
</section>

<style>
  .pane {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    display: flex;
    flex-direction: column;
    padding-bottom: var(--sc-s-4);
    background: var(--sc-surface);
    font-variant-numeric: tabular-nums;
  }
  .pane.fill {
    overflow: hidden;
    padding-bottom: 0;
  }
  .top {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4) var(--sc-s-2);
  }
  .title {
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
  }
  .plugin {
    margin-left: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
    color: var(--sc-muted);
  }
  .jump {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-1) var(--sc-s-3);
    font-size: var(--sc-fs-sm);
  }
  .jlink {
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    color: var(--sc-link);
    cursor: pointer;
  }
  .jlink.sub {
    color: var(--sc-ink-2);
  }
  .jlink:hover {
    color: var(--sc-link-hover);
    text-decoration: underline;
  }
  .sec {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    padding-top: var(--sc-s-3);
    scroll-margin-top: var(--sc-s-2);
  }
  .sec.fill {
    flex: 1 1 auto;
    min-height: 0;
    padding-top: 0;
  }
  .h1,
  .h2 {
    margin: 0;
    padding: 0 var(--sc-s-4);
  }
  .h1 {
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
  }
  .h2 {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink-2);
  }
  .sec.l2 {
    padding-top: var(--sc-s-2);
  }
</style>
