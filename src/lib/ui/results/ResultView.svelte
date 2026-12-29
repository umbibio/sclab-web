<!-- One result, two sizes (ResultView.dc.html). Built from the kind's layout: header, selectors, figure, table.
     compact = stacked in the inspector (figure 160 px, table fills the rest); full = figure and table side by side in
     History & tables. Selectors are shared by the figure and the table. A kind with several figures (DE: volcano, dot
     plot) shows one at a time, picked with a segmented switch; Expand opens it in a plot tab. -->
<script lang="ts">
  import type { ResultInfo } from '../../backend';
  import { fmtInt } from '../../state/clock.svelte';
  import { plots } from '../../state/plots.svelte';
  import { groupLabel, kindOf } from '../../state/resultKinds';
  import { results } from '../../state/results.svelte';
  import Icon from '../Icon.svelte';
  import { dotLayerText } from '../../plot/dotFigure';
  import { expandFigure, pickEntity, pickGroup, pickPeriodicGene, selectCategory, type Origin } from './actions';
  import { PE_TEXT } from '../../periodic';
  import PeakChip from './PeakChip.svelte';
  import PeakTimes from './PeakTimes.svelte';
  import ProfileFigure from './ProfileFigure.svelte';
  import { opOf } from '../../plot/selKeys';
  import DotPlot from './DotPlot.svelte';
  import DotRowsMenu from './DotRowsMenu.svelte';
  import ResultHeader from './ResultHeader.svelte';
  import ResultTable from './ResultTable.svelte';
  import Volcano from './Volcano.svelte';
  import { glossaryScope } from '../../state/glossary.svelte';

  let { info, size }: { info: ResultInfo; size: 'compact' | 'full' } = $props();
  // glossary terms (DE, ...) underlined at their first appearance in the result's panel (feedback-2026-12-17 1c)
  glossaryScope(() => info.key);

  const full = $derived(size === 'full');
  const from: Origin = $derived(full ? 'data' : 'inspector');
  const kind = $derived(kindOf(info));
  const view = $derived(results.view(info.key));
  const brush = $derived(view ? results.brushOf(info.key, view.group, view.identity) : null);
  const fig = $derived(kind.figures.find((f) => f.id === view?.fig) ?? kind.figures[0]);
  /** the dot plot groups by the result's own column: the top 1 gene per contrast in the inspector, 3 in History & tables */
  const groupKey = $derived(String(info.params.group_key ?? ''));
  let brushCount = $state(0);
  type Option = { v: string; label: string; disabled?: boolean };
  /** Skipped contrasts stay in the list, disabled, marked in the option text (native popups don't show tooltips). */
  const contrastOption = (g: string): Option =>
    info.skipped.some((x) => x.group === g) ? { v: g, label: `${groupLabel(g)} · not tested`, disabled: true } : { v: g, label: groupLabel(g) };
  /** Periodic genes: the two groups as a segmented selector with their sizes ("Periodic · 412" | "All · 18,204") */
  const periodic = $derived(info.kind === 'periodic_genes' ? (info.periodic ?? null) : null);
  const segments = $derived(periodic ? [{ v: 'periodic', label: PE_TEXT.periodic(periodic.n_periodic) }, { v: 'all', label: PE_TEXT.all(periodic.n_genes) }] : null);
  const selectors = $derived<{ id: string; label: string; value: string; options: Option[] }[]>(periodic ? [] : [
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

    {#if segments}
      <div class="sel segsel" class:full>
        <div class="seg" role="radiogroup" aria-label="Genes">
          {#each segments as s (s.v)}
            <button type="button" data-sc="seg" role="radio" aria-checked={view.group === s.v} class:on={view.group === s.v} onclick={() => results.setGroup(info.key, s.v)}>{s.label}</button>
          {/each}
        </div>
      </div>
    {:else if kind.layout.includes('selectors')}
      <div class="sel" class:full>
        {#each selectors as s (s.id)}
          <label>
            {s.label}
            <select name="result-select-{s.id}" data-sc="field" class="field" value={s.value} onchange={(e) => select(s.id, e.currentTarget.value)}>
              {#each s.options as o (o.v)}<option value={o.v} disabled={o.disabled}>{o.label}</option>{/each}
            </select>
          </label>
        {/each}
      </div>
    {/if}

    <div class="body" class:full>
      {#if kind.layout.includes('figure')}
        <div class="fig" class:full>
          <div class="figbar">
            {#if kind.figures.length > 1}
              <div class="seg" role="radiogroup" aria-label="Figure">
                {#each kind.figures as f (f.id)}
                  <button type="button" data-sc="seg" role="radio" aria-checked={f.id === fig.id} class:on={f.id === fig.id} onclick={() => results.setFig(info.key, f.id)}>{f.label}</button>
                {/each}
              </div>
            {:else}
              <strong>{fig.label}</strong>
            {/if}
            <span class="grow" aria-hidden="true"></span>
            <!-- the inspector's mini plot follows the choice; it is made in the full plot -->
            {#if full && fig.id === 'dot'}<DotRowsMenu {info} identity={view.identity} column={groupKey} />{/if}
            <button
              type="button"
              data-sc="btn-icon"
              class="icon-btn"
              aria-label="Expand {fig.label.toLowerCase()}"
              title="Expand"
              onclick={() => expandFigure(fig.id, info.key, view.group, view.identity, groupKey, from)}
            >
              <Icon name="maximize-2" size={16} />
            </button>
          </div>
          {#if periodic}
            <!-- the range filtering the table stays in sight over Profile (Peak times draws its own) -->
            {#if fig.id !== 'peaks' && view.peak}
              <div class="peakrow"><PeakChip resultKey={info.key} range={view.peak} units={periodic.t_units} /></div>
            {/if}
            <div class="canvas periodic" class:full>
              {#if fig.id === 'peaks'}
                <PeakTimes {info} size={full ? 'full' : 'mini'} />
              {:else}
                <ProfileFigure {info} size={full ? 'full' : 'mini'} />
              {/if}
            </div>
          {:else}
          <div class="caption">
            {#if fig.id === 'dot'}
              <span>{groupKey} · {dotLayerText(info)}{view.identity !== null ? ` · ${view.identity}` : ''}</span>
            {:else}
              <span>{groupLabel(view.group)}{view.identity !== null ? ` · ${view.identity}` : ''}</span>
              {#if brush}
                <span class="chip">
                  <span class="chiplabel sc-num">{fmtInt(brushCount)} {brushCount === 1 ? 'gene' : 'genes'}</span>
                  <button type="button" data-sc="btn-icon" class="chipx" aria-label="Clear gene filter" title="Clear" onclick={() => results.setBrush(info.key, view.group, view.identity, null)}>
                    <Icon name="x" size={14} />
                  </button>
                </span>
              {/if}
            {/if}
          </div>
          <div class="canvas" class:full class:captioned={!full && fig.id === 'dot'}>
            {#if fig.id === 'dot'}
              <DotPlot
                resultKey={info.key}
                identity={view.identity}
                genes={{ top: full ? 3 : 1, padj: view.padj }}
                size={full ? 'full' : 'mini'}
                selected={plots.shownColor?.gene ?? null}
                onpick={(gene, newTab) => pickEntity('gene', gene, newTab, from)}
                ongroup={(column, group, newTab) => pickGroup(column, group, newTab, from)}
                onopen={() => expandFigure('dot', info.key, view.group, view.identity, groupKey, from)}
              />
            {:else}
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
            {/if}
          </div>
          {/if}
        </div>
      {/if}
      {#if kind.layout.includes('table')}
        <ResultTable
          {info}
          {view}
          {size}
          onentity={(type, value, newTab, e) =>
            type === 'category'
              ? void selectCategory(String(info.params.key_added ?? info.key), value, opOf(e), from)
              : periodic
                ? pickPeriodicGene(info.key, periodic.time_key, value, newTab, from)
                : pickEntity(type, value, newTab, from)}
        />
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
    scrollbar-gutter: stable;
    background: var(--sc-surface);
  }
  /* in the inspector: the inspector's own surface, with the figure and the table on the theme's data surface (insp-data-bg) */
  .rv:not(.full) {
    background: var(--sc-insp-bg, var(--sc-surface));
    --grid-bg: var(--sc-insp-data-bg, var(--sc-surface));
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
  .seg {
    display: inline-flex;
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
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    background: var(--sc-surface);
    color: var(--sc-ink);
  }
  .seg button + button {
    border-left: 1px solid var(--sc-line-strong);
  }
  .seg button.on {
    background: var(--sc-ink);
    color: var(--sc-on-accent);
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
    background: var(--sc-insp-data-bg, transparent);
  }
  /* the mini dot plot keeps its 160 px, its caption under it */
  .canvas.captioned {
    height: 180px;
  }
  .peakrow {
    display: flex;
  }
  /* Profile and Peak times carry their own caption and note */
  .canvas.periodic {
    height: 196px;
  }
  .segsel {
    display: flex;
  }
  .canvas.full {
    flex: 1 1 0;
    min-height: 160px;
    height: auto;
    background: transparent;
  }
  .rv :global(.pane) {
    min-height: 200px;
  }
  .rv.full :global(.pane) {
    flex: 1 1 50%;
    min-height: 0;
  }
</style>
