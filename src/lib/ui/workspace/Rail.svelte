<!-- Left rail (LayoutB.dc.html): Analyze, History & tables, Workflows, Settings. With no dataset, History & tables is
     disabled ("History & tables · no dataset loaded"); Analyze shows the loader, Workflows and Settings still work. -->
<script lang="ts">
  import { datasets } from '../../state/datasets.svelte';
  import { ui, type Section } from '../../state/ui.svelte';
  import Icon from '../Icon.svelte';
  import type { IconName } from '../icons';

  const ITEMS: [Section, string, IconName][] = [
    ['analyze', 'Analyze', 'chart-scatter'],
    ['data', 'History & tables', 'history'],
    ['workflows', 'Workflows', 'workflow'],
    ['settings', 'Settings', 'settings-2'],
  ];
  const off = (id: Section) => id === 'data' && datasets.none;
</script>

<nav aria-label="Workspace sections" data-rail="1">
  {#each ITEMS as [id, label, icon] (id)}
    <button
      type="button"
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
  {/each}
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
  button.on {
    background: var(--sc-rail-active-bg, var(--sc-accent-soft));
    color: var(--sc-rail-active-ink, var(--sc-accent-ink));
  }
</style>
