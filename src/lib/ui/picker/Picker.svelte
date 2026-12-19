<!-- Open data (Picker.dc.html). Sources: S3 (public buckets), URL and Local file. Above them, the Backend card (Python in
     this browser or a Jupyter kernel: KernelConnect, the facts) and the Browser runtime strip (Python boots meanwhile);
     beside them Selected data. Open leads to the size check dialog over this page. With a Jupyter kernel S3 works the same
     (the kernel downloads, this browser signs: Selected data says so). Below them, Example datasets (ExampleDatasets: the deploy's
     demo/demo.json; none without it). Resume session and Import are not built. `embedded` (Picker.dc.html):
     the loader inside the workspace, for the switcher's "Open dataset…" (a quiet "Back to <dataset>" link; the current
     dataset stays until another one opens) and for no dataset after Close. No page header, no Browser runtime card (the
     workspace already runs Python); the host (Workspace) shows the size check over it. -->
<script lang="ts">
  import { dataset } from '../../state/dataset.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { picker, type SourceTab } from '../../state/picker.svelte';
  import { gbText, kernelUi } from '../../state/kernel.svelte';
  import { gb, WASM_LIMIT } from '../../sizing';
  import KernelConnect from '../settings/KernelConnect.svelte';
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
  import ExampleDatasets from './ExampleDatasets.svelte';
  import SizeCheck from '../sizecheck/SizeCheck.svelte';
  import Icon from '../Icon.svelte';
  import { glossaryScope } from '../../state/glossary.svelte';

  let { embedded = false }: { embedded?: boolean } = $props();

  // glossary terms (file types) underlined once per source tab
  glossaryScope(() => picker.tab);

  const kernel = $derived(runtime.backend.kind === 'kernel');
  /** The source tabs, in order. `off`: listed but not usable with this backend (the panel gives the reason). With a
   *  Jupyter kernel, Server files takes Local file's place (Picker.dc.html). */
  const tabs = $derived<{ id: SourceTab; label: string; off: string }[]>([
    { id: 's3', label: 'S3', off: '' },
    { id: 'url', label: 'URL', off: '' },
    kernel ? { id: 'server', label: 'Server files', off: '' } : { id: 'local', label: 'Local file', off: '' },
  ]);
  $effect(() => {
    if (kernel && picker.tab === 'local') picker.tab = 'server';
    else if (!kernel && picker.tab === 'server') picker.tab = 'local';
  });
  /** the tab in view can't be used: its reason and what to do instead */
  const tabNa = $derived.by(() => {
    const t = tabs.find((x) => x.id === picker.tab);
    return t?.off ? { title: t.off, sub: t.id === 's3' ? 'Public objects open from the URL tab' : '' } : null;
  });

  /** Backend card: the segment shown (a kernel in use, else the choice), its facts */
  const local = kernelUi.local;
  const shownBackend = $derived(kernel ? 'kernel' : kernelUi.seg);
  const facts = $derived.by(() => {
    if (shownBackend !== 'kernel')
      return [
        { label: 'Memory limit', value: `${gb(WASM_LIMIT)} · browser limit` },
        { label: 'Steps available', value: 'All steps · except scanorama and doubletdetection' },
        { label: 'Size verdicts', value: `Checked against ${gb(WASM_LIMIT)}` },
      ];
    const m = runtime.memory;
    const limit = m?.limit ?? runtime.env?.memory_limit ?? null;
    const used = m ? gbText(m.used).replace(/\u00a0GB$/, '') : null;
    const limitText =
      kernel && limit
        ? (m?.source ?? runtime.env?.memory_source) === 'host'
          ? `${used ?? '–'} of ${gbText(limit)} · shared machine`
          : `${used ?? '–'} of ${gbText(limit)} · kernel limit`
        : '';
    return [
      { label: 'Memory limit', value: "The kernel's limit · else the machine's memory, shared" },
      { label: 'Steps available', value: 'All steps · some need a package installed' },
      { label: 'Size verdicts', value: limitText ? `Checked against kernel memory · ${limitText}` : 'Checked against kernel memory · after connecting' },
    ];
  });
  function pickBackend(id: 'pyodide' | 'kernel') {
    if (id === 'pyodide') {
      if (kernel) void kernelUi.disconnect();
      else kernelUi.seg = 'pyodide';
    } else if (!kernel) kernelUi.seg = 'kernel';
  }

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

    {#if !embedded}
      <div class="top">
        <section class="card backend" aria-label="Backend">
          <h2 class="panel-title">Backend</h2>
          {#if !local}
            <div role="radiogroup" aria-label="Backend" class="seg">
              <button type="button" data-sc="seg" role="radio" aria-checked={shownBackend === 'pyodide'} disabled={!!runtime.switching} onclick={() => pickBackend('pyodide')}
                >Python in this browser (Pyodide)</button
              >
              <button type="button" data-sc="seg" role="radio" aria-checked={shownBackend === 'kernel'} disabled={!!runtime.switching} onclick={() => pickBackend('kernel')}
                >Jupyter kernel</button
              >
            </div>
          {/if}
          {#if local || shownBackend === 'kernel'}
            <KernelConnect />
          {/if}
          <dl class="facts">
            {#each facts as f (f.label)}
              <div>
                <dt>{f.label}</dt>
                <dd>{f.value}</dd>
              </div>
            {/each}
          </dl>
        </section>
        <section class="card runtime" aria-label="Browser runtime">
          <h2 class="panel-title">Browser runtime</h2>
          <CompactStrip m={strip} />
          {#if runtime.status === 'booting' && !kernel}
            <p class="cap">URL checks work without Python</p>
          {/if}
        </section>
      </div>
    {/if}

    <div class="cols">
      <section class="source" aria-label="Data source">
        <div role="tablist" aria-label="Data source" class="tabs">
          {#each tabs as t (t.id)}
            <!-- a disabled source still opens: its panel gives the reason -->
            <button
              type="button"
              role="tab"
              data-sc="tab"
              id="tab-{t.id}"
              aria-selected={picker.tab === t.id}
              aria-disabled={t.off ? 'true' : undefined}
              title={t.off || undefined}
              aria-controls="panel-source"
              class:on={picker.tab === t.id}
              class:off={!!t.off}
              onclick={() => (picker.tab = t.id)}
            >
              {t.label}
            </button>
          {/each}
        </div>
        <div id="panel-source" role="tabpanel" aria-labelledby="tab-{picker.tab}" class="panel">
          {#if tabNa}
            <div role="status" class="na">
              <Icon name="info" size={16} style="color:var(--sc-muted);margin-top:2px;flex:0 0 auto" />
              <div class="na-lines">
                <strong>{tabNa.title}</strong>
                {#if tabNa.sub}<span>{tabNa.sub}</span>{/if}
              </div>
            </div>
          {:else if picker.tab === 's3'}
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
        {#if !tabNa}<SelectedData />{/if}
      </div>
    </div>

    <ExampleDatasets />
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
    scrollbar-gutter: stable;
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
  .top {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-4);
    align-items: flex-start;
  }
  .backend {
    flex: 999 1 520px;
    min-width: 0;
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .runtime {
    flex: 1 1 340px;
    max-width: 400px;
    min-width: 0;
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .seg {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    box-sizing: border-box;
    min-height: var(--sc-h-md);
    padding: var(--sc-s-1) var(--sc-s-3);
    border: 0;
    border-left: 1px solid var(--sc-line-strong);
    cursor: pointer;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    line-height: var(--sc-lh-tight);
    background: var(--sc-surface);
    color: var(--sc-ink);
  }
  .seg button:first-child {
    border-left: 0;
  }
  .seg button[aria-checked='true'] {
    background: var(--sc-ink);
    color: var(--sc-on-accent);
    border-left-color: var(--sc-ink);
  }
  .facts {
    margin: 0;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
    gap: 0 var(--sc-s-4);
  }
  .facts div {
    padding: var(--sc-s-2) 0;
    border-top: 1px solid var(--sc-line-soft);
  }
  .facts dt {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .facts dd {
    margin: var(--sc-s-1) 0 0;
    font-size: var(--sc-fs-md);
    line-height: var(--sc-lh-body);
    color: var(--sc-ink);
  }
  /* not usable with this backend: it still opens (the panel gives the reason), but reads as disabled */
  .tabs button.off {
    color: var(--sc-faint);
    opacity: 0.6;
    cursor: not-allowed;
  }
  .tabs button.on.off {
    border-bottom-color: var(--sc-faint);
  }
  .na {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-3);
    padding: var(--sc-s-4);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface-2);
    border: 1px solid var(--sc-line-soft);
  }
  .na-lines {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .na-lines strong {
    font-weight: var(--sc-fw-semibold);
  }
  .na-lines span {
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    color: var(--sc-ink-2);
  }
</style>
