<!-- The UMAP panel's fields (HANDOFF "UMAP step: presets and Keep alt-preset UMAPs"): the Layout segmented control
     (multi-select with Keep alt-preset UMAPs on; a sixth "Custom" state with it off and other values), the neighbors
     hint, the toggle, the kept copies it wrote, and the other params folded under "More options". The app's state is
     state/umapPanel; `field` renders a param as the step panel does (Dimensions, Initialization, ...). -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { PanelState, ParamSchema } from '../../backend';
  import { columns } from '../../state/columns.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { embeddings } from '../../state/plots.svelte';
  import { steps } from '../../state/steps.svelte';
  import { umapPanel } from '../../state/umapPanel.svelte';
  import { altUmap, isCustom, PRESET_LABEL, UMAP_PRESETS, UMAP_TEXT } from '../../state/umapPresets';
  import Icon from '../Icon.svelte';
  import ParamField from './ParamField.svelte';

  let {
    name,
    params,
    panel,
    locked,
    open,
    ontoggle,
    field,
  }: {
    name: string;
    params: ParamSchema[];
    panel: PanelState;
    locked: boolean;
    open: boolean;
    ontoggle: () => void;
    field: Snippet<[ParamSchema]>;
  } = $props();

  const vals = $derived(steps.values[name] ?? {});
  const keep = $derived(umapPanel.keep(name));
  const chosen = $derived(umapPanel.presets(name));
  const custom = $derived(!keep && isCustom(chosen, vals.min_dist, vals.spread));
  const keepParam = $derived(params.find((p) => p.name === 'keep_alt_presets'));
  const more = $derived(params.filter((p) => p.name !== 'preset' && p.name !== 'keep_alt_presets' && panel.params[p.name]?.visible !== false));
  const copies = $derived(keep ? embeddings(dataset.summary).filter((e) => altUmap(e.key)) : []);
  const neighbors = $derived(typeof panel.n_neighbors === 'number' ? panel.n_neighbors : null);
  const neighborsKey = $derived(umapPanel.neighborsItem(name));
  const distance = (p: ParamSchema) => p.name === 'min_dist' || p.name === 'spread';
</script>

<div class="param">
  <span class="lbl" id="p-{name}-layout">{UMAP_TEXT.layout}</span>
  <div class="seg" class:six={custom} role={keep ? 'group' : 'radiogroup'} aria-labelledby="p-{name}-layout">
    {#each UMAP_PRESETS as p (p)}
      {@const on = !custom && chosen.includes(p)}
      <button
        type="button"
        data-sc="seg"
        data-preset={p}
        role={keep ? undefined : 'radio'}
        aria-checked={keep ? undefined : on}
        aria-pressed={keep ? on : undefined}
        class:on
        title={UMAP_TEXT.values(p)}
        disabled={locked}
        onclick={() => umapPanel.pick(name, p)}
      >
        {PRESET_LABEL[p]}
      </button>
    {/each}
    {#if custom}
      <!-- a state, not a choice: what edited values are -->
      <button type="button" class="on custom" data-sc="seg" data-preset="custom" role="radio" aria-checked="true" aria-disabled="true" disabled={locked}>
        {PRESET_LABEL.custom}
      </button>
    {/if}
  </div>
  {#if neighbors !== null}
    <p class="hint">
      {UMAP_TEXT.hint(neighbors)}{#if neighborsKey}<button type="button" class="link" data-sc="link" onclick={() => steps.pick(neighborsKey)}>{UMAP_TEXT.hintLink}</button>{:else}{UMAP_TEXT.hintLink}{/if}
    </p>
  {/if}
</div>

{#if keepParam}
  <ParamField
    step={name}
    p={{ ...keepParam, label: UMAP_TEXT.keep, help: '' }}
    ps={panel.params.keep_alt_presets}
    value={keep}
    {locked}
    note={UMAP_TEXT.keepHelp}
    onchange={(v) => umapPanel.setKeep(name, !!v)}
  />
{/if}

{#if copies.length}
  <div class="param" role="group" aria-labelledby="p-{name}-kept">
    <span class="lbl" id="p-{name}-kept">{UMAP_TEXT.kept}</span>
    <ul>
      {#each copies as c (c.key)}
        {@const full = umapPanel.copyName(c.key)}
        <li>
          <span>{full}</span>
          <button type="button" data-sc="btn-icon" class="x" aria-label={UMAP_TEXT.drop(full)} title={UMAP_TEXT.drop(full)} disabled={!!columns.lock} onclick={() => void columns.askDropEmbedding(c.key)}>
            <Icon name="x" size={14} />
          </button>
        </li>
      {/each}
    </ul>
  </div>
{/if}

{#if more.length}
  <div class="more" role="group" aria-label={UMAP_TEXT.more}>
    <button type="button" class="morebtn" aria-expanded={open} onclick={ontoggle}>
      <Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} />
      {UMAP_TEXT.more}
    </button>
    {#if open}
      {#each more as p (p.name)}
        {#if distance(p)}
          <!-- with the toggle off these are editable (an edit makes the layout Custom); on, the presets set them -->
          <ParamField
            step={name}
            {p}
            ps={{ ...panel.params[p.name], enabled: !keep }}
            value={vals[p.name]}
            {locked}
            tip={keep ? UMAP_TEXT.locked : ''}
            onchange={(v) => umapPanel.setDistance(name, p.name as 'min_dist' | 'spread', v)}
          />
        {:else}
          {@render field(p)}
        {/if}
      {/each}
    {/if}
  </div>
{/if}

<style>
  .param {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .lbl {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .seg {
    display: flex;
    justify-self: start;
    align-self: flex-start;
    max-width: 100%;
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    box-sizing: border-box;
    flex: 1 1 auto;
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-2);
    border: 0;
    font-family: inherit;
    font-size: var(--sc-fs-sm);
    line-height: 1;
    cursor: pointer;
    background: var(--sc-surface);
    color: var(--sc-ink-2);
    font-weight: var(--sc-fw-medium);
  }
  /* with Custom, six segments in the 360 px inspector */
  .seg.six button {
    padding: 0 var(--sc-s-1);
  }
  .seg button + button {
    border-left: 1px solid var(--sc-line-strong);
  }
  .seg button.on {
    background: var(--sc-ink);
    color: var(--sc-on-accent);
    font-weight: var(--sc-fw-semibold);
  }
  .seg button:disabled {
    cursor: not-allowed;
    color: var(--sc-faint);
  }
  .seg button.on:disabled {
    background: var(--sc-surface-sunk);
    color: var(--sc-muted);
  }
  .seg button.custom {
    cursor: default;
  }
  .hint {
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-muted);
  }
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    color: var(--sc-link);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-row);
  }
  li span {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .x {
    flex: 0 0 auto;
    width: 20px;
    height: 20px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink-2);
    cursor: pointer;
  }
  .x:hover:not(:disabled) {
    background: var(--sc-surface-sunk);
  }
  .x:disabled {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .more {
    display: flex;
    flex-direction: column;
    gap: var(--sc-field-gap);
  }
  .morebtn {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    align-self: flex-start;
    padding: 0;
    border: 0;
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    line-height: var(--sc-lh-tight);
    color: var(--sc-ink-2);
    cursor: pointer;
  }
  .morebtn:hover {
    color: var(--sc-ink);
  }
</style>
