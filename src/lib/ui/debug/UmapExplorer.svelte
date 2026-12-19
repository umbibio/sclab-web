<!-- The debug UMAP explorer (?debug=umap; the top bar's "UMAP grid" opens it in place of the analysis area): the grid's
     values on the left, the small multiples on the right (one row per n_neighbors, min_dist × spread across), colored by
     one obs column with one shared legend. Plain and functional: no design spec, the app's own controls. Nothing here
     changes the dataset; "Use these" runs the real Neighbors and UMAP steps. -->
<script lang="ts">
  import { gradient, readTheme } from '../../plot/colormaps';
  import { encode, fmtValue } from '../../plot/encode';
  import { saveGridPng } from '../../plot/umapGridDraw';
  import { fmtInt } from '../../state/clock.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { toasts } from '../../state/toasts.svelte';
  import { GRID_TEXT as T, panelLabel, umapGrid as G, type GridPanel } from '../../state/umapGrid.svelte';
  import ProgressBar from '../common/ProgressBar.svelte';
  import UmapGridCell from './UmapGridCell.svelte';

  let root = $state<HTMLDivElement>();

  $effect(() => {
    G.sync();
  });

  const parsed = $derived(G.parsed);
  const meta = $derived(G.meta);
  const enc = $derived(encode(meta?.n ?? 0, G.color, { highlight: [], colorscale: 'viridis', emphasize: false, gene: false }));
  const cols = $derived(Math.max(1, (G.asked?.min_dist.length ?? 1) * (G.asked?.spread.length ?? 1)));
  const secs = (s: number) => `${s < 10 ? s.toFixed(1) : Math.round(s)}\u00a0s`;
  const time = (p: GridPanel) => `${secs(p.seconds)} · graph ${secs(p.graph_seconds)}`;
  const sub = $derived(
    meta
      ? [
          meta.use_rep,
          `dims ${meta.neighbors.dims[0]}–${meta.neighbors.dims[1]}`,
          meta.neighbors.metric,
          ...(meta.neighbors.batch_key ? [`BBKNN by ${meta.neighbors.batch_key}`] : []),
          meta.init,
          `${meta.n_epochs} epochs${meta.n_epochs_auto ? ` (${T.auto})` : ''}`,
          `seed ${meta.seed}`,
          meta.cells ? `${fmtInt(meta.n)} of ${fmtInt(meta.n_obs)} cells` : `${fmtInt(meta.n)} cells`,
        ].join(' · ')
      : '',
  );
  const pct = $derived(G.progress && G.progress.total ? (100 * G.progress.done) / G.progress.total : undefined);

  async function exportGrid() {
    if (!meta || !G.panels.length || !root) return;
    try {
      G.saveJson();
      await saveGridPng(G.fileBase(), {
        title: `${dataset.summary?.name ?? 'dataset'} · UMAP grid`,
        sub: G.colorOf ? `${sub} · colored by ${G.colorOf}` : sub,
        panels: G.panels.map((p) => ({ ...p, label: panelLabel(p), time: time(p) })),
        cols,
        enc,
        theme: readTheme(root),
        legendTitle: G.colorOf,
      });
    } catch (e) {
      toasts.push('error', `Export failed · ${(e as Error).message}`);
    }
  }
</script>

<div class="ux" data-umap-explorer bind:this={root}>
  <header>
    <h2 class="panel-title">{T.title}</h2>
    <span class="cap">Debug · runs on copies · the dataset is not changed</span>
    <span class="grow"></span>
    <button type="button" class="btn" data-sc="btn-secondary" data-grid-export disabled={!G.panels.length || G.running} onclick={exportGrid}>{T.export}</button>
    <button type="button" class="btn" data-sc="btn-ghost" data-grid-close onclick={() => (G.open = false)}>{T.close}</button>
  </header>
  <div class="body">
    <form class="controls" onsubmit={(e) => (e.preventDefault(), void G.run())}>
      <label>
        <span>min_dist</span>
        <input class="field mono" class:bad={!!parsed.errors.minDist} data-sc="field" name="umap-grid-minDist" data-grid-field="minDist" bind:value={G.form.minDist} />
        {#if parsed.errors.minDist}<span class="cap err">{parsed.errors.minDist}</span>{/if}
      </label>
      <label>
        <span>spread</span>
        <input class="field mono" class:bad={!!parsed.errors.spread} data-sc="field" name="umap-grid-spread" data-grid-field="spread" bind:value={G.form.spread} />
        {#if parsed.errors.spread}<span class="cap err">{parsed.errors.spread}</span>{/if}
      </label>
      <label>
        <span>n_neighbors</span>
        <input class="field mono" class:bad={!!parsed.errors.nNeighbors} data-sc="field" name="umap-grid-nNeighbors" data-grid-field="nNeighbors" bind:value={G.form.nNeighbors} />
        {#if parsed.errors.nNeighbors}<span class="cap err">{parsed.errors.nNeighbors}</span>{/if}
      </label>
      <div class="pair">
        <label>
          <span>Init</span>
          <select class="field" data-sc="field" name="umap-grid-init" data-grid-field="init" bind:value={G.form.init}>
            <option value="spectral">Spectral</option>
            <option value="pca">PCA</option>
          </select>
        </label>
        <label>
          <span>Epochs</span>
          <input class="field mono" class:bad={!!parsed.errors.nEpochs} data-sc="field" name="umap-grid-nEpochs" data-grid-field="nEpochs" placeholder={T.auto} bind:value={G.form.nEpochs} />
        </label>
        <label>
          <span>Seed</span>
          <input class="field mono" class:bad={!!parsed.errors.seed} data-sc="field" name="umap-grid-seed" data-grid-field="seed" bind:value={G.form.seed} />
        </label>
      </div>
      {#if parsed.errors.nEpochs || parsed.errors.seed}<span class="cap err">{parsed.errors.nEpochs ?? parsed.errors.seed}</span>{/if}
      <label>
        <span>Representation</span>
        <select class="field mono" data-sc="field" name="umap-grid-rep" data-grid-field="rep" value={G.rep} onchange={(e) => (G.form.rep = e.currentTarget.value)} disabled={!G.reps.length}>
          {#each G.reps as r (r)}<option value={r}>{r}</option>{/each}
        </select>
      </label>
      <label>
        <span>Color by</span>
        <select class="field mono" data-sc="field" name="umap-grid-color" data-grid-field="color" value={G.form.color} onchange={(e) => G.setColor(e.currentTarget.value)}>
          <option value="">{T.noColor}</option>
          {#each G.columns as c (c)}<option value={c}>{c}</option>{/each}
        </select>
      </label>
      <div class="cap-row">
        <label class="check"><input type="checkbox" name="umap-grid-capOn" data-grid-field="capOn" bind:checked={G.form.capOn} /><span>Cell cap</span></label>
        <input class="field mono" class:bad={!!parsed.errors.cap} data-sc="field" name="umap-grid-cap" aria-label="Cell cap" data-grid-field="cap" disabled={!G.form.capOn} bind:value={G.form.cap} />
      </div>
      {#if parsed.errors.cap}<span class="cap err">{parsed.errors.cap}</span>{/if}
      <span class="cap" data-grid-count class:err={!!parsed.errors.grid}>{parsed.errors.grid ?? T.combos(parsed.total)}</span>
      <div class="actions">
        {#if G.running}
          <button type="button" class="btn" data-sc="btn-secondary" data-grid-cancel disabled={G.cancelling} onclick={() => G.cancel()}>{G.cancelling ? T.canceling : T.cancel}</button>
        {:else}
          <button type="submit" class="btn" data-sc="btn-primary" data-grid-run disabled={!!G.blocked} title={G.blocked ?? undefined}>{T.run}</button>
        {/if}
      </div>
      {#if G.running && G.progress}
        <div class="progress" data-grid-progress>
          <ProgressBar pct={pct} label="UMAP grid" />
          <span class="cap mono">UMAP grid · {G.progress.done} of {G.progress.total}</span>
        </div>
      {/if}
      {#if G.blocked && !G.running}<span class="cap" data-grid-blocked>{G.blocked}</span>{/if}
      {#if G.error}<span class="notice danger" data-grid-error>{G.error}</span>{/if}
      {#if G.note}<span class="cap" data-grid-note>{G.note}</span>{/if}
    </form>

    <div class="results">
      {#if meta}
        <p class="cap mono" data-grid-sub>{sub}</p>
        {#if enc.legend.kind === 'categorical'}
          <ul class="legend" data-grid-legend>
            <li class="lt mono">{G.colorOf}</li>
            {#each enc.legend.items as it (it.k)}
              <li><span class="dot" style="background:var(--sc-cat-{it.slot + 1})"></span>{it.label}</li>
            {/each}
            {#if enc.legend.na}<li><span class="dot" style="background:var(--sc-plot-na)"></span>NA</li>{/if}
          </ul>
        {:else if enc.legend.kind === 'continuous'}
          <div class="legend" data-grid-legend>
            <span class="lt mono">{G.colorOf}</span>
            <span class="mono">{fmtValue(enc.legend.min)}</span>
            <span class="bar" style="background:{gradient(enc.legend.scale, 'to right')}"></span>
            <span class="mono">{fmtValue(enc.legend.max)}</span>
          </div>
        {/if}
        <div class="grid" style="grid-template-columns:repeat({cols}, 200px)" data-grid-panels>
          {#each G.panels as p, i (i)}
            <UmapGridCell panel={p} {enc} label={panelLabel(p)} time={time(p)} why={G.useBlocked(i)} onuse={() => void G.use(i)} />
          {/each}
        </div>
      {:else if !G.running}
        <p class="cap empty">Set the values · Run grid</p>
      {/if}
    </div>
  </div>
</div>

<style>
  .ux {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
  }
  header {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
    padding: var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line);
  }
  .grow {
    flex: 1 1 auto;
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
  }
  .controls {
    flex: 0 0 280px;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
    border-right: 1px solid var(--sc-line);
    overflow: auto;
    scrollbar-gutter: stable;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
  }
  .pair {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    gap: var(--sc-s-2);
  }
  .cap-row {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .check {
    flex-direction: row;
    align-items: center;
    gap: var(--sc-s-1);
    white-space: nowrap;
  }
  .bad {
    border-color: var(--sc-danger);
  }
  .err {
    color: var(--sc-danger-ink);
  }
  .actions {
    display: flex;
    gap: var(--sc-s-2);
    margin-top: var(--sc-s-1);
  }
  .progress {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .results {
    flex: 1 1 auto;
    min-width: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-3) var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-1) var(--sc-s-3);
    font-size: var(--sc-fs-sm);
  }
  .legend li {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .lt {
    font-weight: var(--sc-fw-semibold);
  }
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
  }
  .bar {
    width: 160px;
    height: 10px;
    border-radius: 2px;
  }
  .grid {
    display: grid;
    gap: var(--sc-s-4);
  }
  .empty {
    margin-top: var(--sc-s-6);
  }
</style>
