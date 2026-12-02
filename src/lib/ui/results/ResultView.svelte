<!-- One result, two sizes (ResultView.dc.html). Built from the kind's layout: header, selectors, figure, table.
     compact = stacked in the inspector (figure 160 px, table fills the rest); full = figure and table side by side in
     History & tables. Selectors are shared by the figure and the table. Dot plot: deferred. -->
<script lang="ts">
  import type { ResultInfo } from '../../backend';
  import { fmtInt } from '../../state/clock.svelte';
  import { plots } from '../../state/plots.svelte';
  import { groupLabel, kindOf } from '../../state/resultKinds';
  import { results } from '../../state/results.svelte';
  import Icon from '../Icon.svelte';
  import { expandFigure, pickEntity, type Origin } from './actions';
  import ResultHeader from './ResultHeader.svelte';
  import ResultTable from './ResultTable.svelte';
  import Volcano from './Volcano.svelte';

  let { info, size }: { info: ResultInfo; size: 'compact' | 'full' } = $props();

  const full = $derived(size === 'full');
  const from: Origin = $derived(full ? 'data' : 'inspector');
  const kind = $derived(kindOf(info));
  const view = $derived(results.view(info.key));
  const brush = $derived(view ? results.brushOf(info.key, view.group, view.identity) : null);
  let brushCount = $state(0);
  type Option = { v: string; label: string; disabled?: boolean };
  /** Skipped contrasts stay in the list, disabled, marked in the option text (native popups don't show tooltips). */
  const contrastOption = (g: string): Option =>
    info.skipped.some((x) => x.group === g) ? { v: g, label: `${groupLabel(g)} · not tested`, disabled: true } : { v: g, label: groupLabel(g) };
  const selectors = $derived<{ id: string; label: string; value: string; options: Option[] }[]>([
    ...(info.identities.length
      ? [{ id: 'identity', label: 'Cell identity', value: view?.identity ?? '', options: info.identities.map((g) => ({ v: g, label: g })) }]
      : []),
    { id: 'group', label: 'Contrast', value: view?.group ?? '', options: info.groups.map(contrastOption) },
    // "All": no cut-off
    ...(kind.padj && kind.hasPValues(info) && view
      ? [{ id: 'padj', label: 'adj. p ≤', value: view.padj === null ? 'all' : String(view.padj), options: [...kind.padj.map((x) => ({ v: String(x), label: String(x) })), { v: 'all', label: 'All' }] }]
      : []),
  ]);

  function select(id: string, value: string) {
    if (id === 'group') results.setGroup(info.key, value);
    else if (id === 'padj') results.setPadj(info.key, value === 'all' ? null : Number(value));
    else results.setIdentity(info.key, value);
  }
</script>

{#if view}
  <section class="rv" class:full aria-label={info.name}>
    {#if kind.layout.includes('header')}<ResultHeader {info} {size} />{/if}

    {#if kind.layout.includes('selectors')}
      <div class="sel" class:full>
        {#each selectors as s (s.id)}
          <label>
            {s.label}
            <select data-sc="field" class="field" value={s.value} onchange={(e) => select(s.id, e.currentTarget.value)}>
              {#each s.options as o (o.v)}<option value={o.v} disabled={o.disabled}>{o.label}</option>{/each}
            </select>
          </label>
        {/each}
      </div>
    {/if}

    <div class="body" class:full>
      {#if kind.layout.includes('figure')}
        {#each kind.figures as f (f.id)}
          <div class="fig" class:full>
            <div class="figbar">
              <strong>{f.label}</strong>
              <span class="grow" aria-hidden="true"></span>
              <button
                type="button"
                data-sc="btn-icon"
                class="icon-btn"
                aria-label="Expand {f.label.toLowerCase()}"
                title="Expand"
                onclick={() => expandFigure(info.key, view.group, view.identity, from)}
              >
                <Icon name="maximize-2" size={16} />
              </button>
            </div>
            <div class="caption">
              <span>{groupLabel(view.group)}{view.identity !== null ? ` · ${view.identity}` : ''}</span>
              {#if brush}
                <span class="chip">
                  <span class="chiplabel">{fmtInt(brushCount)} {brushCount === 1 ? 'gene' : 'genes'}</span>
                  <button type="button" data-sc="btn-icon" class="chipx" aria-label="Clear gene filter" title="Clear" onclick={() => results.setBrush(info.key, view.group, view.identity, null)}>
                    <Icon name="x" size={14} />
                  </button>
                </span>
              {/if}
            </div>
            <div class="canvas" class:full>
              <Volcano
                resultKey={info.key}
                group={view.group}
                identity={view.identity}
                size={full ? 'full' : 'mini'}
                selected={plots.shownColor?.gene ?? null}
                padj={view.padj}
                {brush}
                bind:brushCount
                onbrush={(b) => results.setBrush(info.key, view.group, view.identity, b)}
                onpick={(gene, newTab) => pickEntity('gene', gene, newTab, from)}
              />
            </div>
          </div>
        {/each}
      {/if}
      {#if kind.layout.includes('table')}
        <ResultTable {info} {view} {size} onentity={(type, value, newTab) => pickEntity(type, value, newTab, from)} />
      {/if}
    </div>
  </section>
{/if}

<style>
  .rv {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: auto;
    background: var(--sc-surface);
    font-variant-numeric: tabular-nums;
  }
  .rv.full {
    overflow: hidden;
  }
  .sel {
    flex: 0 0 auto;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3) var(--sc-s-3);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .sel.full {
    display: flex;
    align-items: flex-end;
    flex-wrap: wrap;
    gap: var(--sc-s-2) var(--sc-s-3);
    padding: var(--sc-s-2) var(--sc-s-4) var(--sc-s-3);
  }
  .sel label {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
  }
  .sel.full label {
    flex: 0 0 auto;
  }
  /* selects size to their content (capped, ellipsis); whole label + select groups wrap together */
  .sel.full select {
    width: auto;
    min-width: 0;
    max-width: 220px;
    text-overflow: ellipsis;
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .body.full {
    flex-direction: row;
  }
  .fig {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    padding: var(--sc-s-2) var(--sc-s-3);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .fig.full {
    flex: 1 1 50%;
    min-width: 0;
    min-height: 0;
    padding: var(--sc-s-2) var(--sc-s-4) var(--sc-s-4);
    border-bottom: 0;
    border-right: 1px solid var(--sc-line-soft);
  }
  .figbar {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-md);
  }
  .figbar strong {
    font-weight: var(--sc-fw-semibold);
  }
  .grow {
    flex: 1 1 auto;
  }
  .caption {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    flex-wrap: wrap;
    min-height: var(--sc-h-sm);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
  }
  .chip {
    position: relative;
    display: inline-flex;
    align-items: center;
    height: var(--sc-h-sm);
    padding: 0 28px 0 var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface);
  }
  .chiplabel {
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    white-space: nowrap;
  }
  .chipx {
    position: absolute;
    right: var(--sc-s-1);
    top: 50%;
    margin-top: -10px;
    width: 20px;
    height: 20px;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-muted);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .canvas {
    position: relative;
    flex: 0 0 auto;
    height: 160px;
    overflow: hidden;
  }
  .canvas.full {
    flex: 1 1 0;
    min-height: 160px;
    height: auto;
  }
  .rv :global(.pane) {
    min-height: 200px;
  }
  .rv.full :global(.pane) {
    flex: 1 1 50%;
    min-height: 0;
  }
</style>
