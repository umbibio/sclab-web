<!-- Settings > Packages (LayoutB.dc.html): the optional packages (install on demand, this session only; Install, Retry,
     Cancel) and the read-only core list. Status is shared with the step panel's install line and job (state/packages).
     "Install at startup" (a proposal) is not built: STARTUP_ENABLED stays false in the state module. A Jupyter kernel: the
     kernel's own environment; Install asks first (InstallDialog: the exact command, where it goes, or why it can't), then
     runs the environment's manager there; its card (KernelInstallCard) sits under the row: progress and output, Stop,
     the outcome; Retry after a failure; "Installed · restart the kernel to use it" + Restart kernel when the kernel had
     an old version imported. Plugins (sclab_web.plugins entry points): read-only, their steps, loaded or why not. -->
<script lang="ts">
  import type { PluginInfo } from '../../backend';
  import { fmtCount } from '../../nb';
  import { packages, type FeatureState } from '../../state/packages.svelte';
  import { kernelRestart } from '../../state/kernelRestart.svelte';
  import { clock } from '../../state/clock.svelte';
  import { installCommand, kernelManager } from '../../state/kernel.svelte';
  import { runtime, toErrorInfo } from '../../state/runtime.svelte';
  import { mb } from '../../state/steps.svelte';
  import { toasts } from '../../state/toasts.svelte';
  import Icon from '../Icon.svelte';
  import KernelInstallCard from './KernelInstallCard.svelte';

  const features = $derived(packages.features);
  const core = $derived(packages.info?.core ?? []);
  const plugins = $derived(packages.info?.plugins ?? []);
  const pluginSteps = (p: PluginInfo) => p.steps.map((s) => s.title).join(', ') || '—';

  const kernel = $derived(runtime.backend.kind === 'kernel');
  /** kernel: the elapsed time of a running install, "0:42" */
  const elapsed = (f: FeatureState) => {
    const s = clock.since(packages.runs[f.feature]?.startedAt);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  /** kernel: a feature the app doesn't install (R's bridge): the command that installs what it misses, to copy */
  const manual = (f: FeatureState) => kernel && f.installable === false && !f.installed;
  const kernelCmd = (f: FeatureState) => {
    const miss = f.packages.filter((p) => !p.version).map((p) => p.name);
    return installCommand((miss.length ? miss : f.packages.map((p) => p.name)).join(' ') || f.feature, kernelManager());
  };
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

  let open = $state<Record<string, boolean>>({});
  let coreOpen = $state(false);

  /** the feature's own package (named like it, else the first); the rest is what it pulls in beyond the core */
  const own = (f: FeatureState) => f.packages.find((p) => p.name === f.feature) ?? f.packages[0];
  const deps = (f: FeatureState) => f.packages.filter((p) => p !== own(f));
  const plural = (n: number) => fmtCount(n, 'package');
  const usedBy = (f: FeatureState) => [...new Set(f.used_by.map((u) => u.title))].join(', ') || '—';
  const download = (f: FeatureState) => `${mb(f.bytes)}${deps(f).length ? ` · ${plural(deps(f).length)}` : ''}`;
  const pct = (f: FeatureState) => Math.round(Math.min(1, Math.max(0, f.progress)) * 100);

  async function install(f: FeatureState) {
    try {
      await packages.install(f.feature);
      toasts.push('success', `${f.feature} installed`);
    } catch (e) {
      const type = toErrorInfo(e).type;
      if (type === 'Cancelled') toasts.push('info', 'Install canceled · nothing installed');
      // a failure shows in the row (Failed · reason, Retry); Stop restarts Python and clears it
      else if (type !== 'Stopped') toasts.push('error', `Can't install ${f.feature} · ${packages.feature(f.feature)?.message ?? 'failed'}`, { label: 'Retry', run: () => void install(f) });
    }
  }

  /** Kernel: the confirm, then the environment's manager; the card under the row shows how it goes. */
  async function kernelInstall(f: FeatureState) {
    const choice = await packages.confirm(f.feature);
    if (!choice) return;
    try {
      const res = await packages.install(f.feature, undefined, choice);
      if (res.restart?.length) toasts.push('warning', `Installed ${f.feature} · restart the kernel to use it`, { label: 'Restart kernel', run: () => kernelRestart.ask() });
      else toasts.push('success', `Installed ${f.feature}${res.version ? ` ${res.version}` : ''}`);
    } catch (e) {
      const type = toErrorInfo(e).type;
      if (type === 'Cancelled') toasts.push('warning', 'Install stopped · the environment may be left partly installed');
      else if (type !== 'Stopped') toasts.push('error', `Can't install ${f.feature} · ${packages.feature(f.feature)?.message ?? 'failed'}`, { label: 'Retry', run: () => void kernelInstall(f) });
    }
  }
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

  <h4 id="set-optional">Optional packages</h4>
  {#if !packages.info}
    <p class="muted">Loading…</p>
  {:else}
    <div role="table" aria-labelledby="set-optional" class="table">
      <div role="rowgroup">
        <div role="row" class="row head">
          <span role="columnheader" aria-label="Details"></span>
          <span role="columnheader">Name</span>
          <span role="columnheader">Used by</span>
          <span role="columnheader">Version</span>
          <span role="columnheader">Download</span>
          <span role="columnheader">Status</span>
          <span role="columnheader" aria-label="Action"></span>
        </div>
      </div>
      <div role="rowgroup">
        {#each features as f (f.feature)}
          {@const isOpen = !!open[f.feature]}
          <div role="row" class="row">
            <span role="cell">
              <button
                type="button"
                class="chev"
                data-sc="btn-ghost"
                title="Details"
                aria-expanded={isOpen}
                aria-label="Details · {f.feature}"
                onclick={() => (open[f.feature] = !isOpen)}
              >
                <Icon name="chevron-right" size={16} class="chev-i {isOpen ? 'turned' : ''}" />
              </button>
            </span>
            <span role="cell" class="name">{f.feature}</span>
            <span role="cell" class="used">{usedBy(f)}</span>
            <span role="cell" class="mono">{kernel ? (f.installed ? (own(f)?.version ?? '–') : '–') : (own(f)?.version ?? '—')}</span>
            <span role="cell" class="dl">{kernel ? '–' : download(f)}</span>
            <span role="cell" class="status">
              {#if kernel}
                <span class="st {f.status}">
                  {#if f.status === 'installed'}<Icon name="circle-check" size={16} />{/if}
                  {#if f.status === 'failed'}<Icon name="circle-x" size={16} />{/if}
                  {#if f.status === 'restart'}<Icon name="triangle-alert" size={16} />{/if}
                  {f.status === 'installed'
                    ? 'Installed'
                    : f.status === 'installing'
                      ? `Installing · ${elapsed(f)}`
                      : f.status === 'failed'
                        ? `Failed · ${f.message}`
                        : f.status === 'restart'
                          ? 'Installed · restart the kernel to use it'
                          : 'Not installed'}
                </span>
                {#if manual(f)}<code class="cmd">{kernelCmd(f)}</code>{/if}
              {:else}
              <span class="st {f.status}">
                {#if f.status === 'installed'}<Icon name="circle-check" size={16} />{/if}
                {#if f.status === 'failed'}<Icon name="circle-x" size={16} />{/if}
                {f.status === 'installed'
                  ? 'Installed'
                  : f.status === 'installing'
                    ? `Installing · ${pct(f)}%`
                    : f.status === 'failed'
                      ? `Failed · ${f.message}`
                      : 'Not installed'}
              </span>
              {#if f.status === 'installing'}
                <span
                  class="track"
                  role="progressbar"
                  aria-label="Installing {f.feature}"
                  aria-valuemin="0"
                  aria-valuemax="100"
                  aria-valuenow={pct(f)}><span class="fill" style="width:{pct(f)}%"></span></span
                >
              {/if}
              {/if}
            </span>
            <span role="cell" class="act">
              {#if kernel}
                {#if manual(f)}
                  {@const cmd = kernelCmd(f)}
                  <button type="button" class="btn btn-sm" data-sc="btn-secondary" aria-label="Copy {cmd}" onclick={() => copy(f.feature, cmd)}
                    >{copied === f.feature ? 'Copied' : 'Copy'}</button
                  >
                {:else if f.status === 'restart'}
                  <button
                    type="button"
                    class="btn btn-sm"
                    data-sc="btn-secondary"
                    disabled={!!kernelRestart.block}
                    title={kernelRestart.block || undefined}
                    onclick={() => kernelRestart.ask()}>Restart kernel</button
                  >
                {:else if f.status === 'not-installed' || f.status === 'failed'}
                  <button
                    type="button"
                    class="btn btn-sm"
                    data-sc="btn-secondary"
                    aria-label="{f.status === 'failed' ? 'Retry' : 'Install'} {f.feature}"
                    disabled={!!packages.ask}
                    onclick={() => void kernelInstall(f)}>{f.status === 'failed' ? 'Retry' : 'Install'}</button
                  >
                {/if}
              {:else if f.status === 'installing'}
                <button
                  type="button"
                  class="btn btn-sm"
                  data-sc="btn-secondary"
                  aria-label="Cancel installing {f.feature}"
                  disabled={!packages.canCancel(f.feature)}
                  title={packages.canCancel(f.feature) ? undefined : 'Waiting for another install'}
                  onclick={() => packages.cancel(f.feature)}>Cancel</button
                >
              {:else if f.status !== 'installed'}
                <button
                  type="button"
                  class="btn btn-sm"
                  data-sc="btn-secondary"
                  aria-label="{f.status === 'failed' ? 'Retry' : 'Install'} {f.feature}"
                  onclick={() => void install(f)}>{f.status === 'failed' ? 'Retry' : 'Install'}</button
                >
              {/if}
            </span>
          </div>
          {#if kernel && packages.runs[f.feature]}
            <div role="row">
              <div role="cell" aria-colspan="7" class="detail">
                <KernelInstallCard feature={f.feature} />
              </div>
            </div>
          {/if}
          {#if isOpen}
            <div role="row">
              <div role="cell" aria-colspan="7" class="detail">
                {#if deps(f).length}
                  <div class="deps">
                    <span class="deps-head">Includes {plural(deps(f).length)}</span>
                    <span class="mono">{deps(f).map((d) => `${d.name} ${d.version ?? ''}`.trim()).join(' · ')}</span>
                    <span class="muted">Core packages not counted</span>
                  </div>
                {:else}
                  <span class="muted">No other packages</span>
                {/if}
              </div>
            </div>
          {/if}
        {/each}
      </div>
    </div>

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
  .row {
    display: grid;
    grid-template-columns: 28px 136px minmax(0, 1fr) 64px 120px 176px 72px;
    column-gap: var(--sc-s-3);
    align-items: center;
    min-height: 52px;
    padding: var(--sc-s-2) var(--sc-s-3) var(--sc-s-2) var(--sc-s-1);
    border-top: 1px solid var(--sc-line-soft);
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
  .row.head,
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
  .chev {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink-2);
    cursor: pointer;
  }
  .chev :global(.chev-i),
  .core-btn :global(.chev-i) {
    display: block;
    transition: transform var(--sc-dur-2);
  }
  .chev :global(.turned),
  .core-btn :global(.turned) {
    transform: rotate(90deg);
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
  .dl {
    min-width: 0;
    color: var(--sc-ink-2);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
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
  .st.restart {
    color: var(--sc-warn-ink);
    font-weight: var(--sc-fw-medium);
  }
  .st.installing {
    color: var(--sc-run-ink);
  }
  .st :global(svg) {
    flex: 0 0 auto;
  }
  .track {
    display: block;
    width: 100%;
    max-width: 140px;
    height: 2px;
    border-radius: 1px;
    background: var(--sc-line-soft);
    overflow: hidden;
  }
  .fill {
    display: block;
    height: 100%;
    background: var(--sc-run);
  }
  .act {
    display: flex;
    justify-content: flex-end;
  }
  .detail {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding: var(--sc-s-1) var(--sc-s-3) var(--sc-s-3) calc(var(--sc-s-1) + 28px + var(--sc-s-3));
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
  }
  .deps {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .deps-head {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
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
