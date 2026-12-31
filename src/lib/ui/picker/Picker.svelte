<!-- Open data (Picker.dc.html). Sources: This computer (folders added here, FoldersSource), Single dataset (one file or
     folder by dialog or drop), URL and S3; on a kernel Server files first (spec open-folders.md §1). Above them, the Backend card (Python in
     this browser or a Jupyter kernel: KernelConnect, the memory limit line and
     "Packages…", which opens the Packages list in a dialog) and the Browser runtime strip (Python boots meanwhile);
     beside them Selected data. Open leads to the size check dialog over this page. With a Jupyter kernel S3 works the same
     (the kernel downloads, this browser signs: Selected data says so). Below them, Example datasets (ExampleDatasets: the deploy's
     demo/demo.json; none without it). Resume session and Import are not built. `embedded` (Picker.dc.html):
     the loader inside the workspace, for the switcher's "Open dataset…" (a quiet "Back to <dataset>" link; the current
     dataset stays until another one opens) and for no dataset after Close. No page header, no Browser runtime card (the
     workspace already runs Python); the host (Workspace) shows the size check over it. `header` false: the start page
     inside the workspace's frame with nothing open (docs/contracts/start-page.md): the frame has the header (StartHeader)
     and the rail; the page scrolls in its box. "Stored in this browser" (StoredDatasets) in the right column under Selected
     data, on the start page only. -->
<script lang="ts">
  import { dataset } from '../../state/dataset.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { browserTab, picker, type SourceTab } from '../../state/picker.svelte';
  import { FOLDERS_TEXT, localFolders } from '../../state/localFolders.svelte';
  import FoldersSource from './FoldersSource.svelte';
  import { kernelUi } from '../../state/kernel.svelte';
  import { WASM_LIMIT } from '../../sizing';
  import { limitLine } from '../../memory';
  import GlossaryText from '../common/GlossaryText.svelte';
  import PackagesDialog from '../settings/PackagesDialog.svelte';
  import KernelConnect from '../settings/KernelConnect.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import StartHeader from './StartHeader.svelte';
  import CompactStrip from '../boot/CompactStrip.svelte';
  import { stripModel } from '../boot/bootModel';
  import LocalSource from './LocalSource.svelte';
  import S3Source from './S3Source.svelte';
  import ServerSource from './ServerSource.svelte';
  import SelectedData from './SelectedData.svelte';
  import UrlSource from './UrlSource.svelte';
  import ExampleDatasets from './ExampleDatasets.svelte';
  import StoredDatasets from './StoredDatasets.svelte';
  import RecentSessions from '../sessions/RecentSessions.svelte';
  import StartBand from '../sessions/StartBand.svelte';
  import SizeCheck from '../sizecheck/SizeCheck.svelte';
  import Icon from '../Icon.svelte';
  import { glossaryScope } from '../../state/glossary.svelte';

  let { embedded = false, header = true }: { embedded?: boolean; header?: boolean } = $props();

  // glossary terms (file types) underlined once per source tab
  glossaryScope(() => picker.tab);

  const kernel = $derived(runtime.backend.kind === 'kernel');
  /** The source tabs, in order. `off`: listed but not usable here (the panel gives the reason). With a Jupyter kernel,
   *  Server files comes first (Picker.dc.html). This computer browses folders added here (off without a folder picker:
   *  Firefox, Safari, phones); Single dataset is one file or folder (on a kernel one file, uploaded). */
  const tabs = $derived<{ id: SourceTab; label: string; off: string }[]>([
    ...(kernel ? [{ id: 'server' as const, label: 'Server files', off: '' }] : []),
    { id: 'folders', label: FOLDERS_TEXT.tab, off: localFolders.supported ? '' : FOLDERS_TEXT.unsupported },
    { id: 'local', label: FOLDERS_TEXT.single, off: '' },
    { id: 'url', label: 'URL', off: '' },
    { id: 's3', label: 'S3', off: '' },
  ]);
  // a kernel connected: Server files; back in the browser, the browser's last tab
  let wasKernel: boolean | null = null;
  $effect(() => {
    if (kernel && wasKernel !== true && (picker.tab === 'local' || picker.tab === 'folders')) picker.tab = 'server';
    else if (!kernel && picker.tab === 'server') picker.tab = browserTab();
    wasKernel = kernel;
  });
  // This computer off (no folder picker): never the tab in view (its tooltip says why; Selected data stays)
  $effect(() => {
    if (picker.tab === 'folders' && !localFolders.supported) picker.tab = 'local';
  });
  /** the tab in view can't be used: its reason and what to do instead */
  const tabNa = $derived.by(() => {
    const t = tabs.find((x) => x.id === picker.tab);
    return t?.off && t.id !== 'folders' ? { title: t.off, sub: t.id === 's3' ? 'Public objects open from the URL tab' : '' } : null;
  });

  /** Backend card: the segment shown (a kernel in use, else the choice), its facts */
  const local = kernelUi.local;
  const shownBackend = $derived(kernel ? 'kernel' : kernelUi.seg);
  /** "Memory limit · 4.3 GB" (the browser), "Kernel limit · 64 GB" (a server; "—" until connected) */
  const limitText = $derived(
    shownBackend === 'kernel' ? limitLine(true, kernel ? (runtime.memory?.limit ?? runtime.env?.memory_limit ?? null) : null) : limitLine(false, WASM_LIMIT),
  );
  let pkgOpen = $state(false);
  function pickBackend(id: 'pyodide' | 'kernel') {
    if (id === 'pyodide') {
      if (kernel) void kernelUi.disconnect();
      else kernelUi.seg = 'pyodide';
    } else if (!kernel) kernelUi.seg = 'kernel';
  }

  const strip = $derived(stripModel());
  /** embedded: after Open dataset… with a dataset open (the No-dataset state has nothing to go back to), or from the Datasets page */
  const embedBack = $derived(embedded ? datasets.backTitle : null);
</script>

<div class="page" class:inset={embedded || !header} data-start-page={!embedded || undefined}>
  {#if !embedded && header}
    <StartHeader />
  {/if}

  <main>
    {#if embedBack}
      <div>
        <button type="button" class="back" data-sc="link" disabled={!!dataset.pending} onclick={() => datasets.back()}>
          <Icon name="arrow-left" size={16} />Back to {embedBack}
        </button>
      </div>
    {/if}
    <h1 class="screen-title">Open data</h1>
    {#if !embedded}<StartBand />{/if}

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
          <p class="limit"><GlossaryText text={limitText} /></p>
          <button type="button" class="pk-link" data-sc="link" onclick={() => (pkgOpen = true)}>Packages…</button>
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
      <!-- the main column: the source card, the examples under it (a tall right column doesn't push them down) -->
      <div class="main-col" data-start-main>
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
                onclick={() => picker.useTab(t.id)}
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
            {:else if picker.tab === 'folders'}
              <FoldersSource />
            {:else}
              <LocalSource />
            {/if}
          </div>
        </section>

        <ExampleDatasets />
      </div>

      <div class="side">
        {#if !tabNa}<SelectedData />{/if}
        {#if !embedded}<RecentSessions />{/if}
        {#if !embedded}<StoredDatasets />{/if}
      </div>
    </div>
  </main>
</div>

{#if dataset.pending && !embedded}
  <SizeCheck />
{/if}
{#if pkgOpen}
  <PackagesDialog onclose={() => (pkgOpen = false)} />
{/if}

<style>
  .page {
    min-height: 100%;
    display: flex;
    flex-direction: column;
    background: var(--sc-canvas);
  }
  /* inside the workspace's frame: fills the loader's box and scrolls on its own */
  .page.inset {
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
  .main-col {
    flex: 999 1 600px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-4);
  }
  .source {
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
  .limit {
    margin: 0;
    color: var(--sc-muted);
    line-height: var(--sc-lh-body);
  }
  .pk-link {
    align-self: flex-start;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    cursor: pointer;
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
