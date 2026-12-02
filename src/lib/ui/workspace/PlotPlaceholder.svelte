<!-- Plot area (LayoutB.dc.html frame): the plot tab strip (HANDOFF "Plot tabs") over the current tab. The scatter itself
     is not built: the main tab shows the data shape, what it is colored by and the obs columns. A gene tab names its
     gene; a volcano tab draws the figure. Tab strip not built: the overflow menu (tabs scroll instead). -->
<script lang="ts">
  import { fmtInt } from '../../state/clock.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { colorName, MAIN, plots } from '../../state/plots.svelte';
  import { groupLabel } from '../../state/resultKinds';
  import { results } from '../../state/results.svelte';
  import { pickEntity } from '../results/actions';
  import Icon from '../Icon.svelte';
  import Volcano from '../results/Volcano.svelte';

  const sum = $derived(dataset.summary);
  const act = $derived(plots.active);
  const color = $derived(plots.colorBy);
  const tabBrush = $derived(act?.kind === 'volcano' ? results.brushOf(act.key, act.group, act.identity) : null);
  const tabPadj = $derived(act?.kind === 'volcano' ? (results.view(act.key)?.padj ?? null) : null);
  let brushCount = $state(0);

  const all = $derived([
    { id: MAIN, label: plots.mainLabel, main: true },
    ...plots.tabs.map((t) => ({ id: t.id, label: plots.label(t), main: false })),
  ]);

  function onKey(e: KeyboardEvent, i: number) {
    const k = e.key;
    if (k !== 'ArrowLeft' && k !== 'ArrowRight' && k !== 'Home' && k !== 'End') return;
    e.preventDefault();
    const n = all.length;
    const j = k === 'Home' ? 0 : k === 'End' ? n - 1 : (i + (k === 'ArrowRight' ? 1 : -1) + n) % n;
    plots.focus(all[j].id);
    document.getElementById(`ptab-${all[j].id}`)?.focus();
  }

  // middle click closes a tab
  function aux(e: MouseEvent, id: string, main: boolean) {
    if (e.button === 1 && !main) {
      e.preventDefault();
      plots.close(id);
    }
  }
</script>

<div class="area">
  <div class="frame">
    <div class="strip">
      <div role="tablist" aria-label="Plots" class="list">
        {#each all as t, i (t.id)}
          <span class="tabwrap">
            <button
              type="button"
              role="tab"
              id="ptab-{t.id}"
              data-sc="tab"
              class="tab"
              class:on={plots.current === t.id}
              class:x={!t.main}
              aria-selected={plots.current === t.id}
              tabindex={plots.current === t.id ? 0 : -1}
              title={t.label}
              onclick={() => plots.focus(t.id)}
              onkeydown={(e) => onKey(e, i)}
              onauxclick={(e) => aux(e, t.id, t.main)}
            >
              {#if t.main}<Icon name="chart-scatter" size={16} />{/if}
              <span class="label">{t.label}</span>
            </button>
            {#if !t.main}
              <button type="button" data-sc="btn-icon" class="close" aria-label="Close {t.label}" title="Close" onclick={() => plots.close(t.id)}>
                <Icon name="x" size={14} />
              </button>
            {/if}
          </span>
        {/each}
      </div>
    </div>

    <div class="pane" role="tabpanel" aria-label={act ? plots.label(act) : plots.mainLabel}>
      {#if !act}
        <div class="scroll">
          {#if sum}
            <div class="shape">
              <strong>{fmtInt(sum.n_obs)} × {fmtInt(sum.n_vars)}</strong>
              <span class="cap">cells × genes</span>
              {#if color}
                <span class="chip" role="group" aria-label="Colored by {colorName(color)}">
                  <span class="chiplabel mono">{colorName(color)}</span>
                  <button type="button" data-sc="btn-icon" class="chipx" aria-label="Clear color" title="Clear" onclick={() => plots.clearColor()}>
                    <Icon name="x" size={14} />
                  </button>
                </span>
              {/if}
            </div>
            <div class="obs">
              <div role="table" aria-label="Cell annotations">
                <div role="row" class="row head">
                  <span role="columnheader">Cell annotation</span>
                  <span role="columnheader">Kind</span>
                </div>
                {#each sum.obs as c (c.name)}
                  <div role="row" class="row">
                    <span role="cell" class="mono name">{c.name}</span>
                    <span role="cell" class="kind">{c.kind}{c.n_categories !== undefined ? `, ${c.n_categories}` : ''}</span>
                  </div>
                {/each}
              </div>
              {#if !sum.obs.length}<p class="cap">No cell annotations</p>{/if}
            </div>
          {/if}
        </div>
      {:else if act.kind === 'color'}
        <div class="scroll">
          <div class="shape">
            <strong>{plots.label(act)}</strong>
            <span class="cap">colored by {colorName(act.color)}</span>
          </div>
        </div>
      {:else}
        <div class="fig">
          <div class="figcap">
            <span>{groupLabel(act.group)}{act.identity !== null ? ` · ${act.identity}` : ''}</span>
            {#if tabBrush}
              <span class="chip">
                <span class="chiplabel">{fmtInt(brushCount)} {brushCount === 1 ? 'gene' : 'genes'}</span>
                <button type="button" data-sc="btn-icon" class="chipx" aria-label="Clear gene filter" title="Clear" onclick={() => results.setBrush(act.key, act.group, act.identity, null)}>
                  <Icon name="x" size={14} />
                </button>
              </span>
            {/if}
          </div>
          <div class="figbody">
            <Volcano
              resultKey={act.key}
              group={act.group}
              identity={act.identity}
              size="full"
              selected={act.gene ?? plots.colorBy?.gene ?? null}
              padj={tabPadj}
              brush={tabBrush}
              bind:brushCount
              onbrush={(b) => results.setBrush(act.key, act.group, act.identity, b)}
              onpick={(gene, newTab) => {
                plots.pickGeneFromTab(act.id, gene, newTab);
              }}
            />
          </div>
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .area {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-3) var(--sc-s-4) var(--sc-s-4);
  }
  .frame {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--sc-plot-bg);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-lg);
  }
  .strip {
    flex: 0 0 auto;
    display: flex;
    border-bottom: 1px solid var(--sc-line-soft);
    overflow-x: auto;
    scrollbar-width: thin;
  }
  .list {
    display: flex;
    min-width: 0;
  }
  .tabwrap {
    position: relative;
    display: inline-flex;
    flex: 0 0 auto;
    max-width: 220px;
  }
  .tab {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
    height: 32px;
    margin-bottom: -1px;
    padding: 0 var(--sc-s-3);
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    line-height: 1;
    white-space: nowrap;
    color: var(--sc-muted);
    cursor: pointer;
  }
  .tab.x {
    padding-right: 32px;
  }
  .tab.on {
    border-bottom-color: var(--sc-accent);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
  }
  .label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .close {
    position: absolute;
    right: 6px;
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
  .pane {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .scroll {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-4);
    padding: var(--sc-s-4);
    overflow: auto;
  }
  .shape {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sc-s-2);
  }
  .shape strong {
    font-size: var(--sc-fs-xl);
    font-weight: var(--sc-fw-semibold);
    letter-spacing: var(--sc-tracking-tight);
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
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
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
  .obs {
    max-width: 520px;
  }
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 160px;
    gap: var(--sc-s-2);
    padding: 6px 0;
    border-top: 1px solid var(--sc-line-soft);
  }
  .row.head {
    border-top: 0;
    border-bottom: 1px solid var(--sc-line);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-muted);
  }
  .name {
    overflow-wrap: anywhere;
  }
  .kind {
    color: var(--sc-ink-2);
  }
  .fig {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-2) var(--sc-s-3) var(--sc-s-3);
  }
  .figcap {
    flex: 0 0 auto;
    min-height: var(--sc-h-sm);
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
  }
  .figbody {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
  }
</style>
