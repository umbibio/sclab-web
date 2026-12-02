<!-- Plot area (LayoutB.dc.html frame): the plot tab strip (HANDOFF "Plot tabs") over the current tab. The main tab and
     the colored tabs draw the cell plot (CellPlot) with their own controls; a volcano tab draws the figure. Only the
     tab in view is mounted, so hidden tabs fetch nothing. Tab strip not built: the overflow menu (tabs scroll instead). -->
<script lang="ts">
  import { fmtInt } from '../../state/clock.svelte';
  import { MAIN, plots } from '../../state/plots.svelte';
  import { groupLabel } from '../../state/resultKinds';
  import { results } from '../../state/results.svelte';
  import { views } from '../../state/views.svelte';
  import Icon from '../Icon.svelte';
  import CellPlot from '../plot/CellPlot.svelte';
  import Volcano from '../results/Volcano.svelte';

  const act = $derived(plots.active);
  const tabBrush = $derived(act?.kind === 'volcano' ? results.brushOf(act.key, act.group, act.identity) : null);
  const tabPadj = $derived(act?.kind === 'volcano' ? (results.view(act.key)?.padj ?? null) : null);
  let brushCount = $state(0);
  let figBody = $state<HTMLDivElement>();
  let volcano = $state<ReturnType<typeof Volcano>>();

  /** Pin on a result figure: a snapshot of what it draws (PNG only, not restorable, not saved in the file). The picture
   *  is the canvas now; the PNG is drawn again at the Views dpi by the figure's own drawing. */
  function pinFigure(name: string) {
    const cv = figBody?.querySelector('canvas');
    if (!cv || !cv.width) return;
    views.snapshot(name, cv, cv.clientWidth, cv.clientHeight, volcano?.snapshot() ?? null);
  }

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
        <CellPlot tabId={MAIN} controls={plots.mainControls} highlight={plots.mainHighlight} name={plots.mainLabel} />
      {:else if act.kind === 'color'}
        {#key act.id}<CellPlot tabId={act.id} controls={act.controls} highlight={act.highlight} name={plots.label(act)} />{/key}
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
            <span class="grow" aria-hidden="true"></span>
            <button type="button" class="btn btn-sm" data-sc="btn-secondary" title="Snapshot · PNG only" onclick={() => pinFigure(plots.label(act))}>
              <Icon name="pin" size={16} />Pin
            </button>
          </div>
          <div class="figbody" bind:this={figBody}>
            <Volcano
              bind:this={volcano}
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
  .grow {
    flex: 1 1 auto;
  }
  .figbody {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
  }
</style>
