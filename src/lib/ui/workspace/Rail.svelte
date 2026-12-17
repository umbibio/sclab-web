<!-- Left rail (LayoutB.dc.html): Analyze, History & tables, Workflows, Settings. The left panel collapsed
     (LeftPanel.svelte; spec 2026-12-17): its expand button on top, and a Files icon that opens the panel with Files
     expanded; Settings at the bottom. With no dataset, History & tables is
     disabled ("History & tables · no dataset loaded"); Analyze shows the loader, Workflows and Settings still work. The
     footer: the app's version ("v0.1.0-dev.42", " · pinned" on a pinned address; state/appVersion.svelte.ts), opens
     Settings › About. -->
<script lang="ts">
  import { appVersion, VERSION_TEXT } from '../../state/appVersion.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { ui, type Section } from '../../state/ui.svelte';
  import { leftPanel } from '../../state/leftPanel.svelte';
  import { PANEL_TEXT } from '../../files';
  import Icon from '../Icon.svelte';
  import type { IconName } from '../icons';

  const ITEMS: [Section, string, IconName][] = [
    ['analyze', 'Analyze', 'chart-scatter'],
    ['data', 'History & tables', 'history'],
    ['workflows', 'Workflows', 'workflow'],
  ];
  const off = (id: Section) => id === 'data' && datasets.none;
</script>

{#snippet item(id: Section, label: string, icon: IconName, cls = '')}
  <button
    type="button"
    class={cls}
    data-sc={ui.section === id ? undefined : 'btn-ghost'}
    title={off(id) ? `${label} · no dataset loaded` : label}
    aria-current={ui.section === id ? 'page' : undefined}
    aria-disabled={off(id)}
    class:on={ui.section === id}
    class:off={off(id)}
    onclick={() => {
      if (!off(id)) ui.goto(id);
    }}
  >
    <Icon name={icon} size={20} />
    <span>{label}</span>
  </button>
{/snippet}

<nav aria-label="Workspace sections" data-rail="1">
  <button type="button" class="tog" data-sc="btn-ghost" aria-label={PANEL_TEXT.panelExpand} title={PANEL_TEXT.panelExpand} data-panel-expand onclick={() => leftPanel.setOpen(true)}>
    <Icon name="panel-left-open" size={18} />
  </button>
  {#each ITEMS as [id, label, icon] (id)}{@render item(id, label, icon)}{/each}
  <button type="button" data-sc="btn-ghost" title={PANEL_TEXT.files} data-rail-files onclick={() => leftPanel.openFiles()}>
    <Icon name="files" size={20} />
    <span>{PANEL_TEXT.files}</span>
  </button>
  {@render item('settings', 'Settings', 'settings-2', 'bottom')}
  <button type="button" class="ver" data-version title={VERSION_TEXT.labelTip} onclick={() => appVersion.openAbout()}>{appVersion.label}</button>
</nav>

<style>
  nav {
    flex: 0 0 72px;
    width: 72px;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    padding: var(--sc-s-2) var(--sc-s-1);
    background: var(--sc-rail-bg, var(--sc-surface-2));
    border-right: 1px solid var(--sc-rail-line, var(--sc-line-soft));
  }
  button {
    min-height: 60px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--sc-s-1);
    padding: var(--sc-s-2) var(--sc-s-1);
    border: 0;
    border-radius: var(--sc-r-md);
    background: transparent;
    color: var(--sc-rail-ink, var(--sc-ink-2));
    font-family: inherit;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    line-height: var(--sc-lh-tight);
    text-align: center;
    cursor: pointer;
  }
  button.off {
    color: var(--sc-rail-faint, var(--sc-faint));
    cursor: not-allowed;
  }
  /* the footer under the last item: the version, monospace 11 px muted; wraps after "-" in the 72 px rail */
  button.tog {
    min-height: 0;
    padding: var(--sc-s-1);
  }
  button.bottom {
    margin-top: auto;
  }
  button.ver {
    min-height: 0;
    padding: var(--sc-s-1) 2px;
    color: var(--sc-muted);
    font-family: var(--sc-font-mono);
    font-size: 11px;
    font-weight: normal;
    overflow-wrap: anywhere;
  }
  button.ver:hover {
    color: var(--sc-ink);
  }
  button.on {
    background: var(--sc-rail-active-bg, var(--sc-accent-soft));
    color: var(--sc-rail-active-ink, var(--sc-accent-ink));
  }
</style>
