<!-- Packages (docs/contracts/packages-memory.md §1): one list for Settings › Packages and the Open dialog's Packages
     dialog. "Browser | Server" on top while a server is connected (it starts on Server); "Installed" and "Available"
     groups; a row: the package (monospace), its version, what it enables (server setup's notes, e.g. "Doublet detection
     · scrublet"), and on the right Install (Available) or nothing (Installed). A browser install runs at once (its
     progress and Cancel in the row); a server install asks first with the exact command (InstallDialog), its card
     (KernelInstallCard) under the row; Retry after a failure, Restart kernel when an old version was imported; R's
     bridge (only on servers with R) can't install from the app: its command to copy. The Browser list while a server
     is in use: the bundle's packages, nothing installable there. -->
<script lang="ts">
  import { featureGroups, featureNote, ownPackage } from '../../packagesView';
  import { packages, type FeatureState } from '../../state/packages.svelte';
  import { kernelRestart } from '../../state/kernelRestart.svelte';
  import { clock } from '../../state/clock.svelte';
  import { installCommand, kernelManager, kernelUi } from '../../state/kernel.svelte';
  import { runtime, toErrorInfo } from '../../state/runtime.svelte';
  import { toasts } from '../../state/toasts.svelte';
  import KernelInstallCard from './KernelInstallCard.svelte';

  /** where Python runs now: a server (a Jupyter kernel) or this browser */
  const kernel = $derived(runtime.backend.kind === 'kernel');
  /** Browser | Server: both only while a server is connected (and the page isn't the server's own app) */
  const both = $derived(kernel && !kernelUi.local);
  let pick = $state<'browser' | 'server' | null>(null);
  const seg = $derived(pick ?? (kernel ? 'server' : 'browser'));
  // another backend took over: start on the one in use again
  $effect(() => {
    void runtime.gen;
    pick = null;
  });
  /** the list shown is the backend's in use (installable), else the browser's while a server is in use */
  const live = $derived(seg === 'server' ? kernel : !kernel);
  $effect(() => {
    if (!live) void packages.loadBundle();
  });

  const OFF = 'Browser backend not in use';
  const shown = $derived<FeatureState[]>(
    live
      ? packages.features
      : (packages.browserFeatures ?? []).map((f) => ({ ...f, installed: false, status: 'not-installed' as const, progress: 0, message: '' })),
  );
  const groups = $derived(featureGroups(shown));
  const loading = $derived(live ? !packages.info : !packages.browserFeatures);

  const version = (f: FeatureState) => ownPackage(f)?.version ?? '—';
  const pct = (f: FeatureState) => Math.round(Math.min(1, Math.max(0, f.progress)) * 100);
  /** kernel: the elapsed time of a running install, "0:42" */
  const elapsed = (f: FeatureState) => {
    const s = clock.since(packages.runs[f.feature]?.startedAt);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  /** kernel: a feature the app doesn't install (R's bridge): the command that installs what it misses, to copy */
  const manual = (f: FeatureState) => kernel && live && f.installable === false && !f.installed;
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

  /** Browser: no confirm. */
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

  /** Server: the confirm with the exact command, then the environment's manager; the card under the row shows how it goes. */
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

<div class="pk">
  {#if both}
    <div role="radiogroup" aria-label="Backend" class="seg">
      <button type="button" data-sc="seg" role="radio" aria-checked={seg === 'browser'} class:on={seg === 'browser'} onclick={() => (pick = 'browser')}>Browser</button>
      <button type="button" data-sc="seg" role="radio" aria-checked={seg === 'server'} class:on={seg === 'server'} onclick={() => (pick = 'server')}>Server</button>
    </div>
  {/if}

  {#if loading}
    <p class="muted">Loading…</p>
  {:else}
    {#each [['Installed', groups.installed], ['Available', groups.available]] as const as [title, list] (title)}
      {#if list.length}
        <div class="group">
          <h4 id="pk-{title.toLowerCase()}">{title}</h4>
          <div role="table" aria-labelledby="pk-{title.toLowerCase()}" class="table">
            <div role="rowgroup">
              {#each list as f (f.feature)}
                {@const own = ownPackage(f)}
                <div role="row" class="row">
                  <span role="cell" class="name" title={f.feature}>{own?.name ?? f.feature}</span>
                  <span role="cell" class="ver">{version(f)}</span>
                  <span role="cell" class="note">
                    {#if f.status === 'failed'}
                      <span class="st failed">Failed · {f.message}</span>
                    {:else if f.status === 'restart'}
                      <span class="st restart">Installed · restart the kernel to use it</span>
                    {:else if f.status === 'installing'}
                      <span class="st installing">{kernel ? `Installing · ${elapsed(f)}` : `Installing · ${pct(f)}%`}</span>
                      {#if !kernel}
                        <span class="track" role="progressbar" aria-label="Installing {f.feature}" aria-valuemin="0" aria-valuemax="100" aria-valuenow={pct(f)}
                          ><span class="fill" style="width:{pct(f)}%"></span></span
                        >
                      {/if}
                    {:else}
                      {featureNote(f)}
                    {/if}
                    {#if manual(f)}<code class="cmd">{kernelCmd(f)}</code>{/if}
                  </span>
                  <span role="cell" class="act">
                    {#if !live}
                      <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled title={OFF} aria-label="Install {f.feature}">Install</button>
                    {:else if manual(f)}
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
                    {:else if f.status === 'installing'}
                      {#if !kernel}
                        <button
                          type="button"
                          class="btn btn-sm"
                          data-sc="btn-secondary"
                          aria-label="Cancel installing {f.feature}"
                          disabled={!packages.canCancel(f.feature)}
                          title={packages.canCancel(f.feature) ? undefined : 'Waiting for another install'}
                          onclick={() => packages.cancel(f.feature)}>Cancel</button
                        >
                      {/if}
                    {:else if f.status === 'not-installed' || f.status === 'failed'}
                      <button
                        type="button"
                        class="btn btn-sm"
                        data-sc="btn-secondary"
                        aria-label="{f.status === 'failed' ? 'Retry' : 'Install'} {f.feature}"
                        disabled={kernel && !!packages.ask}
                        onclick={() => void (kernel ? kernelInstall(f) : install(f))}>{f.status === 'failed' ? 'Retry' : 'Install'}</button
                      >
                    {/if}
                  </span>
                </div>
                {#if kernel && live && packages.runs[f.feature]}
                  <div role="row">
                    <div role="cell" aria-colspan="4" class="detail"><KernelInstallCard feature={f.feature} /></div>
                  </div>
                {/if}
              {/each}
            </div>
          </div>
        </div>
      {/if}
    {/each}
  {/if}
</div>

<style>
  .pk {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-4);
    min-width: 0;
  }
  .muted {
    margin: 0;
    color: var(--sc-muted);
  }
  .seg {
    display: inline-flex;
    align-self: flex-start;
    align-items: stretch;
    box-sizing: border-box;
    height: var(--sc-h-md);
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    box-sizing: border-box;
    height: 100%;
    padding: 0 var(--sc-s-3);
    border: 0;
    border-left: 1px solid var(--sc-line-strong);
    cursor: pointer;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    line-height: 1;
    white-space: nowrap;
    background: var(--sc-surface);
    color: var(--sc-ink);
  }
  .seg button:first-child {
    border-left: 0;
  }
  .seg button.on {
    background: var(--sc-ink);
    color: var(--sc-on-accent);
  }
  .group {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  h4 {
    margin: 0;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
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
    grid-template-columns: minmax(120px, 160px) 80px minmax(0, 1fr) 88px;
    column-gap: var(--sc-s-3);
    align-items: center;
    min-height: 44px;
    padding: var(--sc-s-1) var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
  }
  [role='rowgroup'] > .row:first-child {
    border-top: 0;
  }
  .name {
    min-width: 0;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
    overflow-wrap: anywhere;
  }
  .ver {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .note {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    color: var(--sc-ink-2);
    line-height: var(--sc-lh-snug);
  }
  .st {
    overflow-wrap: anywhere;
    font-variant-numeric: tabular-nums;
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
  .cmd {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink);
    overflow-wrap: anywhere;
    user-select: all;
  }
  .act {
    display: flex;
    justify-content: flex-end;
  }
  .detail {
    padding: 0 var(--sc-s-3) var(--sc-s-3);
    font-size: var(--sc-fs-sm);
  }
</style>
