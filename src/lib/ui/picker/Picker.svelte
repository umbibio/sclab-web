<!-- Open data (Picker.dc.html). Sources: S3 (public buckets), URL and Local file. Beside them, the Browser runtime strip
     (Python boots meanwhile) and Selected data. Open leads to the size check dialog over this page.
     Backend card, Resume session, Import and Example datasets are not built in this milestone. `embedded` (Picker.dc.html):
     the loader inside the workspace, for the switcher's "Open dataset…" (a quiet "Back to <dataset>" link; the current
     dataset stays until another one opens) and for no dataset after Close. No page header, no Browser runtime card (the
     workspace already runs Python); the host (Workspace) shows the size check over it. -->
<script lang="ts">
  import { dataset } from '../../state/dataset.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { picker, type SourceTab } from '../../state/picker.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { ui } from '../../state/ui.svelte';
  import AppHeader from '../common/AppHeader.svelte';
  import CompactStrip from '../boot/CompactStrip.svelte';
  import { stripModel } from '../boot/bootModel';
  import LocalSource from './LocalSource.svelte';
  import S3Source from './S3Source.svelte';
  import ServerSource from './ServerSource.svelte';
  import SelectedData from './SelectedData.svelte';
  import UrlSource from './UrlSource.svelte';
  import SizeCheck from '../sizecheck/SizeCheck.svelte';
  import Icon from '../Icon.svelte';

  let { embedded = false }: { embedded?: boolean } = $props();

  /** with a Jupyter kernel, Server files takes Local file's place (Picker.dc.html) */
  const kernel = $derived(runtime.backend.kind === 'kernel');
  const TABS = $derived<[SourceTab, string][]>([
    ['s3', 'S3'],
    ['url', 'URL'],
    kernel ? ['server', 'Server files'] : ['local', 'Local file'],
  ]);
  $effect(() => {
    if (kernel && picker.tab === 'local') picker.tab = 'server';
    else if (!kernel && picker.tab === 'server') picker.tab = 'local';
  });

  const strip = $derived(stripModel());
  /** the dataset Back returns to: the current one, else the one left for an open that failed */
  const backTo = $derived(datasets.current ?? datasets.rec(datasets.lastId) ?? null);
  /** embedded: only after Open dataset… with a dataset open (the No-dataset state has nothing to go back to) */
  const embedBack = $derived(embedded ? datasets.backLink : null);

  function details(hash = '') {
    ui.bootReturn = 'picker';
    ui.screen = 'boot';
    if (hash) requestAnimationFrame(() => document.getElementById(hash)?.scrollIntoView());
  }
</script>

<div class="page" class:embedded>
  {#if !embedded}
    <AppHeader label="Open data">
      {#if backTo}
        <button type="button" class="link" disabled={!!dataset.pending} onclick={() => datasets.back()}>Back to {backTo.name}</button>
      {/if}
      <button type="button" class="link" onclick={() => details()}>Startup details</button>
      <button type="button" class="link" onclick={() => details('notices')}>Third-party notices</button>
    </AppHeader>
  {/if}

  <main>
    {#if embedBack}
      <div>
        <button type="button" class="back" data-sc="link" disabled={!!dataset.pending} onclick={() => datasets.back()}>
          <Icon name="arrow-left" size={16} />Back to {embedBack.name}
        </button>
      </div>
    {/if}
    <h1 class="screen-title">Open data</h1>

    <div class="cols">
      <section class="source" aria-label="Data source">
        <div role="tablist" aria-label="Data source" class="tabs">
          {#each TABS as [id, label] (id)}
            <button
              type="button"
              role="tab"
              data-sc="tab"
              id="tab-{id}"
              aria-selected={picker.tab === id}
              aria-controls="panel-source"
              class:on={picker.tab === id}
              onclick={() => (picker.tab = id)}
            >
              {label}
            </button>
          {/each}
        </div>
        <div id="panel-source" role="tabpanel" aria-labelledby="tab-{picker.tab}" class="panel">
          {#if picker.tab === 's3'}
            <S3Source />
          {:else if picker.tab === 'url'}
            <UrlSource />
          {:else if picker.tab === 'server'}
            <ServerSource />
          {:else}
            <LocalSource />
          {/if}
        </div>
      </section>

      <div class="side">
        {#if !embedded}
          <section class="card runtime" aria-label="Browser runtime">
            <h2 class="panel-title">Browser runtime</h2>
            <CompactStrip m={strip} />
            {#if runtime.status === 'booting'}
              <p class="cap">URL checks work without Python</p>
            {/if}
          </section>
        {/if}
        <SelectedData />
      </div>
    </div>
  </main>
</div>

{#if dataset.pending && !embedded}
  <SizeCheck />
{/if}

<style>
  .page {
    min-height: 100%;
    display: flex;
    flex-direction: column;
    background: var(--sc-canvas);
  }
  /* inside the workspace: fills the loader's box and scrolls on its own */
  .page.embedded {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
  }
  .back {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    cursor: pointer;
  }
  .back:disabled {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  main {
    flex: 1 1 auto;
    width: 100%;
    max-width: 1320px;
    margin: 0 auto;
    padding: var(--sc-s-4) var(--sc-s-4) 72px;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-4);
  }
  .cols {
    display: flex;
    gap: var(--sc-s-4);
    align-items: flex-start;
  }
  .source {
    flex: 999 1 600px;
    min-width: 0;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    overflow: hidden;
  }
  .tabs {
    display: flex;
    gap: var(--sc-s-1);
    padding: 0 var(--sc-s-2);
    border-bottom: 1px solid var(--sc-line);
  }
  .tabs button {
    display: inline-flex;
    align-items: center;
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-3);
    margin-bottom: -1px;
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-muted);
    cursor: pointer;
    white-space: nowrap;
  }
  .tabs button.on {
    border-bottom-color: var(--sc-accent);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
  }
  .panel {
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .side {
    flex: 1 1 340px;
    max-width: 400px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-4);
  }
  .runtime {
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
</style>
