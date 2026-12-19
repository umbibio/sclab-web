<!-- The left panel (spec 2026-12-17, "Files in the left panel"). Expanded (260 px): the workspace's pages as compact
     rows (Analyze · Datasets · Files · History & tables · Workflows; docs/contracts/datasets-files-pages.md §0) with the
     collapse button, then Datasets (its content height, up to 40 %) and Files (the rest, scrolling on its
     own), each collapsing on its sticky header; Settings and the version pinned at the bottom. Collapsed: the rail
     (Rail.svelte), whose Files icon opens the panel with Files expanded. Open and collapsed states are remembered per
     browser (state/leftPanel.svelte.ts). -->
<script lang="ts">
  import { appVersion, VERSION_TEXT } from '../../state/appVersion.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { leftPanel } from '../../state/leftPanel.svelte';
  import { ui, type Section } from '../../state/ui.svelte';
  import { PANEL_TEXT as P } from '../../files';
  import { NAV_TEXT } from '../../pages';
  import Icon from '../Icon.svelte';
  import type { IconName } from '../icons';
  import Rail from '../workspace/Rail.svelte';
  import DatasetsList from './DatasetsList.svelte';
  import FilesPanel from './FilesPanel.svelte';
  import PanelSection from './PanelSection.svelte';

  const ITEMS: [Section, string, IconName][] = [
    ['analyze', NAV_TEXT.analyze, 'chart-scatter'],
    ['datasets', NAV_TEXT.datasets, 'database'],
    ['files', NAV_TEXT.files, 'files'],
    ['data', NAV_TEXT.data, 'history'],
    ['workflows', NAV_TEXT.workflows, 'workflow'],
  ];
  const off = (id: Section) => id === 'data' && datasets.none;
</script>

{#snippet item(id: Section, label: string, icon: IconName)}
  <button
    type="button"
    class="nav"
    class:on={ui.section === id}
    class:off={off(id)}
    title={off(id) ? `${label} · no dataset loaded` : undefined}
    aria-current={ui.section === id ? 'page' : undefined}
    aria-disabled={off(id)}
    onclick={() => {
      if (!off(id)) ui.goto(id);
    }}
  >
    <Icon name={icon} size={16} />
    <span>{label}</span>
  </button>
{/snippet}

{#if leftPanel.open}
  <nav class="panel" aria-label="Workspace sections" data-left-panel>
    <div class="top">
      <div class="navs">
        {#each ITEMS as [id, label, icon] (id)}{@render item(id, label, icon)}{/each}
      </div>
      <button type="button" class="tog" data-sc="btn-icon" aria-label={P.panelCollapse} title={P.panelCollapse} data-panel-collapse onclick={() => leftPanel.setOpen(false)}>
        <Icon name="panel-left-close" size={16} />
      </button>
    </div>
    <PanelSection
      id="datasets"
      title={P.datasets}
      count={datasets.list.length}
      collapsed={leftPanel.collapsed.datasets}
      ontoggle={() => leftPanel.toggle('datasets')}
      expand={{ label: NAV_TEXT.openDatasets, run: () => ui.goto('datasets') }}
    >
      <DatasetsList />
    </PanelSection>
    <FilesPanel />
    <div class="foot">
      {@render item('settings', P.settings, 'settings-2')}
      <button type="button" class="ver" data-version title={VERSION_TEXT.labelTip} onclick={() => appVersion.openAbout()}>{appVersion.label}</button>
    </div>
  </nav>
{:else}
  <Rail />
{/if}

<style>
  .panel {
    flex: 0 0 260px;
    width: 260px;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--sc-rail-bg, var(--sc-surface-2));
    border-right: 1px solid var(--sc-rail-line, var(--sc-line-soft));
  }
  .top {
    display: flex;
    align-items: flex-start;
    gap: 2px;
    padding: var(--sc-s-2) var(--sc-s-1) var(--sc-s-1);
  }
  .navs {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .nav {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: 32px;
    padding: 0 var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-md);
    background: transparent;
    color: var(--sc-rail-ink, var(--sc-ink-2));
    font: inherit;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    text-align: left;
    cursor: pointer;
  }
  .nav:hover {
    color: var(--sc-ink);
  }
  .nav.on {
    background: var(--sc-rail-active-bg, var(--sc-accent-soft));
    color: var(--sc-rail-active-ink, var(--sc-accent-ink));
  }
  .nav.off {
    color: var(--sc-rail-faint, var(--sc-faint));
    cursor: not-allowed;
  }
  .tog {
    flex: 0 0 auto;
    width: 28px;
    height: 28px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .foot {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    padding: var(--sc-s-1);
    border-top: 1px solid var(--sc-rail-line, var(--sc-line-soft));
  }
  .foot .nav {
    flex: 1 1 auto;
  }
  .ver {
    flex: 0 1 auto;
    min-width: 0;
    padding: 2px 4px;
    border: 0;
    background: transparent;
    color: var(--sc-muted);
    font-family: var(--sc-font-mono);
    font-size: 11px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    cursor: pointer;
  }
  .ver:hover {
    color: var(--sc-ink);
  }
</style>
