<!-- Left rail (LayoutB.dc.html): page buttons only. Analysis first: Analyze · History & tables · Workflows, a thin
     divider, Datasets · Files · Genomes (docs/contracts/genomes.md), then Settings and the version at the bottom (docs/contracts/datasets-files-pages.md §0;
     order changed by the user 2026-12-20, the left panel removed). The same rail on the start page (docs/contracts/start-page.md):
     with no dataset, History & tables is disabled ("Open a dataset first"); Analyze shows the start page, Workflows,
     Datasets, Files, Genomes and Settings still work. The
     footer: a keyboard icon ("Keyboard shortcuts · ?", opens the shortcuts dialog), then the app's version ("v0.1.0-dev.42", " · pinned" on a pinned address; state/appVersion.svelte.ts), opens
     Settings › About. -->
<script lang="ts">
  import { appVersion, VERSION_TEXT } from '../../state/appVersion.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { ui, type Section } from '../../state/ui.svelte';
  import { NAV_TEXT } from '../../pages';
  import { START_TEXT } from '../../startPage';
  import Icon from '../Icon.svelte';
  import type { IconName } from '../icons';
  import { openShortcuts } from '../../state/shortcuts.svelte';
  import { KEYS, SHORTCUTS_TEXT, withKeys } from '../../util/shortcuts';

  /** the rail's order (the user, 2026-12-20): analysis first, a divider, then the data pages */
  const RAIL_GROUPS: [Section, string, IconName][][] = [
    [
      ['analyze', NAV_TEXT.analyze, 'chart-scatter'],
      ['data', NAV_TEXT.data, 'history'],
      ['workflows', NAV_TEXT.workflows, 'workflow'],
    ],
    [
      ['datasets', NAV_TEXT.datasets, 'database'],
      ['files', NAV_TEXT.files, 'files'],
      ['genomes', NAV_TEXT.genomes, 'dna'],
    ],
  ];

  /** needs a dataset: History & tables (Workflows works without one) */
  const off = (id: Section) => id === 'data' && datasets.none;
</script>

{#snippet item(id: Section, label: string, icon: IconName, cls = '')}
  <button
    type="button"
    class={cls}
    data-nav={id}
    data-sc={ui.section === id ? undefined : 'btn-ghost'}
    title={off(id) ? START_TEXT.openFirst : label}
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
  {#each RAIL_GROUPS as group, i (i)}
    {#if i > 0}<span class="divider" role="separator" data-rail-divider></span>{/if}
    {#each group as [id, label, icon] (id)}{@render item(id, label, icon)}{/each}
  {/each}
  {@render item('settings', 'Settings', 'settings-2', 'bottom')}
  <button type="button" class="keys" data-rail-keys aria-label={SHORTCUTS_TEXT.title} aria-keyshortcuts={KEYS.help} title={withKeys(SHORTCUTS_TEXT.title, 'help')} onclick={openShortcuts}>
    <Icon name="keyboard" size={20} />
  </button>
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
  /* needs a dataset: icon and label at 45%, no hover (tokens.css skips aria-disabled), the default cursor */
  button.off {
    cursor: default;
  }
  button.off > :global(*) {
    opacity: 0.45;
  }
  /* the footer under the last item: the version, monospace 11 px muted; wraps after "-" in the 72 px rail */
  .divider {
    flex: 0 0 auto;
    height: 1px;
    margin: var(--sc-s-1) var(--sc-s-2);
    background: var(--sc-rail-line, var(--sc-line-soft));
  }
  button.bottom {
    margin-top: auto;
  }
  button.keys {
    min-height: 0;
    padding: var(--sc-s-1);
    color: var(--sc-muted);
  }
  button.keys:hover {
    color: var(--sc-ink);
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
