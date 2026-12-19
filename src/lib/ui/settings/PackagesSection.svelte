<!-- Settings > Packages: the Packages list (PackagesList, docs/contracts/packages-memory.md §1: Browser | Server while a
     server is connected, Installed and Available, Install), then the read-only core list and the plugins
     (sclab_web.plugins entry points: their steps, loaded or why not). The Open dialog's Packages… shows the same list in a
     dialog (PackagesDialog). -->
<script lang="ts">
  import type { PluginInfo } from '../../backend';
  import { packages } from '../../state/packages.svelte';
  import { installCommand, kernelManager } from '../../state/kernel.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import Icon from '../Icon.svelte';
  import PackagesList from './PackagesList.svelte';
  const core = $derived(packages.info?.core ?? []);
  const plugins = $derived(packages.info?.plugins ?? []);
  const pluginSteps = (p: PluginInfo) => p.steps.map((s) => s.title).join(', ') || '—';
  const kernel = $derived(runtime.backend.kind === 'kernel');
  let copied = $state('');
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  function copy(key: string, cmd: string) {
    try {
      void navigator.clipboard?.writeText(cmd);
    } catch {
      /* clipboard refused */
    }
    copied = key;
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => (copied = ''), 1500);
  }
  $effect(() => () => clearTimeout(copyTimer));
  let coreOpen = $state(false);
</script>

<section aria-labelledby="set-packages">
  <h3 id="set-packages">Packages</h3>
  {#if kernel}
    <p>Installed in the kernel's environment</p>
  {:else}
    <div class="notes">
      <p>Installed packages last for this session</p>
      <p class="muted">Reloading the page clears installs</p>
    </div>
  {/if}

  <PackagesList />

  {#if packages.info}
    <button
      type="button"
      class="btn core-btn"
      data-sc="btn-ghost"
      aria-expanded={coreOpen}
      aria-controls="set-core"
      onclick={() => (coreOpen = !coreOpen)}
    >
      <Icon name="chevron-right" size={16} class="chev-i {coreOpen ? 'turned' : ''}" />Core packages · {core.length}
    </button>
    {#if coreOpen}
      <div id="set-core" class="core">
        <p class="muted">{kernel ? "In the kernel's environment · read-only" : 'Loaded with the app · read-only'}</p>
        <div role="table" aria-label="Core packages" class="core-grid">
          {#each core as c (c.name)}
            <div role="row" class="core-row"><span role="cell">{c.name}</span><span role="cell" class="core-ver">{c.version ?? '—'}</span></div>
          {/each}
        </div>
      </div>
    {/if}

    <h4 id="set-plugins">Plugins</h4>
    {#if !plugins.length}
      <p class="muted">No plugins installed</p>
    {:else}
      <div role="table" aria-labelledby="set-plugins" class="table">
        <div role="rowgroup">
          <div role="row" class="prow head">
            <span role="columnheader">Name</span>
            <span role="columnheader">Steps</span>
            <span role="columnheader">Version</span>
            <span role="columnheader">Status</span>
          </div>
        </div>
        <div role="rowgroup">
          {#each plugins as p (p.name + (p.package ?? ''))}
            <div role="row" class="prow">
              <span role="cell" class="name">{p.package ?? p.name}</span>
              <span role="cell" class="used">{pluginSteps(p)}</span>
              <span role="cell" class="mono">{p.version ?? '—'}</span>
              <span role="cell" class="status">
                {#if p.error}
                  <span class="st failed" title={p.error}><Icon name="circle-x" size={16} />Failed · {p.error}</span>
                {:else}
                  <span class="st installed"><Icon name="circle-check" size={16} />Loaded</span>
                {/if}
                {#if p.needs?.length}
                  <!-- a step that can't run for a missing package: what to install (the step's reason links here) -->
                  {@const cmd = installCommand(p.needs.join(' '), kernelManager())}
                  <span class="st">Needs {p.needs.join(' · ')}</span>
                  {#if kernel}
                    <code class="cmd">{cmd}</code>
                    <button type="button" class="btn btn-sm" data-sc="btn-secondary" aria-label="Copy {cmd}" onclick={() => copy(p.name, cmd)}
                      >{copied === p.name ? 'Copied' : 'Copy'}</button
                    >
                  {/if}
                {/if}
              </span>
            </div>
          {/each}
        </div>
      </div>
    {/if}
  {/if}
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  h3 {
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  h4 {
    margin: var(--sc-s-2) 0 0;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  p {
    margin: 0;
    line-height: var(--sc-lh-body);
  }
  .notes {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .muted {
    color: var(--sc-muted);
  }
  .cmd {
    display: block;
    margin-top: var(--sc-s-1);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    color: var(--sc-ink);
    overflow-wrap: anywhere;
    user-select: all;
  }
  .mono {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
    font-variant-numeric: tabular-nums;
  }
  .table {
    display: flex;
    flex-direction: column;
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-lg);
    overflow: hidden;
  }
  .prow {
    display: grid;
    grid-template-columns: 136px minmax(0, 1fr) 64px minmax(0, 1.4fr);
    column-gap: var(--sc-s-3);
    align-items: center;
    min-height: 44px;
    padding: var(--sc-s-2) var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
  }
  .prow.head {
    min-height: var(--sc-h-md);
    padding-top: 0;
    padding-bottom: 0;
    border-top: 0;
    background: var(--sc-surface-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-muted);
  }
  .name {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
    overflow-wrap: anywhere;
  }
  .used {
    min-width: 0;
    color: var(--sc-ink);
    line-height: var(--sc-lh-snug);
  }
  .status {
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sc-s-1);
  }
  .st {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    min-width: 0;
    overflow-wrap: anywhere;
    font-variant-numeric: tabular-nums;
    color: var(--sc-muted);
  }
  .st.installed {
    color: var(--sc-ok-ink);
    font-weight: var(--sc-fw-medium);
  }
  .st.failed {
    color: var(--sc-danger-ink);
    font-weight: var(--sc-fw-medium);
  }
  .st :global(svg) {
    flex: 0 0 auto;
  }
  .core-btn :global(.chev-i) {
    display: block;
    transition: transform var(--sc-dur-2);
  }
  .core-btn :global(.turned) {
    transform: rotate(90deg);
  }
  .core-btn {
    align-self: flex-start;
    gap: var(--sc-s-1);
    margin-left: calc(-1 * var(--sc-s-2));
    padding: 0 var(--sc-s-2) 0 var(--sc-s-1);
    font-weight: var(--sc-fw-semibold);
  }
  .core {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .core-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    column-gap: var(--sc-s-6);
  }
  .core-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--sc-s-2);
    padding: 6px 0;
    border-bottom: 1px solid var(--sc-line-soft);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
  }
  .core-ver {
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
</style>
