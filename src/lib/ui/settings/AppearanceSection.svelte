<!-- Settings > Appearance (LayoutB.dc.html "Appearance"): the theme picker. One card per theme (a layout thumbnail in the theme's
     colours: top bar, rail, step row, plot card, inspector; the name; a check on the current one), three groups of three per
     row: the base themes, tinted panels, patterns. A click applies the theme to the whole app and saves it in the browser
     (localStorage `sclab.theme`). -->
<script lang="ts">
  import { theme } from '../../theme/theme.svelte';
  import { THEMES, themeThumb, type Theme } from '../../theme/themes';
  import Icon from '../Icon.svelte';

  const GROUPS: { id: string; label: string; items: Theme[] }[] = [
    { id: 'theme', label: 'Theme', items: THEMES.filter((t) => !t.group) },
    { id: 'panels', label: 'With tinted panels', items: THEMES.filter((t) => t.group === 'panels') },
    { id: 'patterns', label: 'Patterns', items: THEMES.filter((t) => t.group === 'patterns') },
  ];
  // the thumbnails depend only on the theme table
  const thumbs = new Map(THEMES.map((t) => [t.id, themeThumb(t.id)]));
</script>

<section aria-labelledby="set-appearance">
  <h3 id="set-appearance">Appearance</h3>
  {#each GROUPS as g, i (g.id)}
    <span id="set-theme-{g.id}" class="group" class:first={i === 0}>{g.label}</span>
    <div class="grid" role="group" aria-labelledby="set-theme-{g.id}">
      {#each g.items as t (t.id)}
        {@const on = theme.id === t.id}
        <button type="button" class="card" class:on data-sc="theme-card" aria-pressed={on} onclick={() => theme.set(t.id)}>
          <span class="thumb" aria-hidden="true">
            {#each thumbs.get(t.id) ?? [] as b (b.tip)}<span title={b.tip} style={b.style}></span>{/each}
          </span>
          <span class="name-row">
            <span class="name">{t.name}</span>
            {#if on}<Icon name="check" size={16} class="check" />{/if}
          </span>
        </button>
      {/each}
    </div>
  {/each}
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
  .group {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    line-height: 16px;
    color: var(--sc-muted);
    margin-top: var(--sc-s-2);
  }
  .group.first {
    font-size: var(--sc-fs-md);
    line-height: inherit;
    color: var(--sc-ink);
    margin-top: 0;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--sc-s-2);
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    box-sizing: border-box;
    min-width: 0;
    padding: var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    background: var(--sc-surface);
    color: var(--sc-ink);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: var(--sc-lh-tight);
    text-align: left;
    cursor: pointer;
  }
  .card.on {
    border-color: var(--sc-accent);
    box-shadow: inset 0 0 0 1px var(--sc-accent);
  }
  .thumb {
    position: relative;
    display: block;
    height: 56px;
    box-sizing: border-box;
    border: 1px solid rgba(27, 30, 35, 0.14);
    border-radius: var(--sc-r-sm);
    overflow: hidden;
  }
  .name-row {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    min-width: 0;
    padding: 0 2px;
  }
  .name {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: var(--sc-fw-medium);
  }
  .card.on .name {
    font-weight: var(--sc-fw-semibold);
  }
  .name-row :global(.check) {
    flex: 0 0 auto;
    color: var(--sc-accent);
  }
</style>
