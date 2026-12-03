<!-- Inspector Plot tab (PlotControls.dc.html): the controls of the cell plot in view (the main plot or a colored tab;
     each keeps its own). Axes: Data (Metadata or an embedding; a change resets the axes), Dimensions (2D only for
     now), X and Y (components of the embedding, or numeric obs columns). Color: the obs column, or a gene (search,
     then a removable chip; the column shows "gene"), its layer and the color scale. Size: marker size, emphasize.
     Appearance: opacity, equal aspect, hover info. Not built: Size column, Density contours, Histogram, Plot size.
     Locked while a Guided Pseudotime path is drawn, so the path matches the plot (LayoutB drawing mode). -->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import { axisKey, basisName, colorColumns, COLORSCALES, componentName, embeddings, numericColumns, plots, type Colorscale } from '../../state/plots.svelte';
  import Icon from '../Icon.svelte';
  import { pseudotime } from '../../state/pseudotime.svelte';

  const c = $derived(plots.shownControls);
  const s = $derived(dataset.summary);
  const meta = $derived(c?.data_key === 'metadata');
  const emb = $derived(embeddings(s));
  const dataOpts = $derived.by(() => {
    const opts = [{ v: 'metadata', label: 'Metadata' }, ...emb.map((o) => ({ v: o.key, label: basisName(o.key) }))];
    if (c && !opts.some((o) => o.v === c.data_key)) opts.push({ v: c.data_key, label: basisName(c.data_key) });
    return opts;
  });
  const axisOpts = $derived.by(() => {
    if (!c) return [];
    if (meta) return numericColumns(s).map((v) => ({ v, label: v }));
    const width = emb.find((o) => o.key === c.data_key)?.width ?? 2;
    return Array.from({ length: width }, (_, i) => ({ v: axisKey(c.data_key, i), label: componentName(c.data_key, i) }));
  });
  const withCurrent = (opts: { v: string; label: string }[], v: string) => (v && !opts.some((o) => o.v === v) ? [...opts, { v, label: v }] : opts);

  const columns = $derived.by(() => {
    const cols = colorColumns(s);
    return c?.color && !cols.includes(c.color) ? [...cols, c.color] : cols;
  });
  const colorKind = $derived(c?.gene ? 'numeric' : (s?.obs.find((o) => o.name === c?.color)?.kind ?? null));
  const continuous = $derived(colorKind === 'numeric');

  /** The default layer of a gene, as sclab picks it: the unscaled layer named like X without "_scale", else X. */
  const defaultLayer = $derived.by(() => {
    const xn = s?.x_name ?? '';
    const l = xn.endsWith('_scale') ? xn.slice(0, -'_scale'.length) : '';
    return l && s?.layers.includes(l) ? l : 'X';
  });
  const layerOpts = $derived([{ v: 'X', label: s?.x_name ? `X · ${s.x_name}` : 'X' }, ...(s?.layers ?? []).map((v) => ({ v, label: v }))]);
  const layer = $derived(c?.gene?.layer ?? defaultLayer);
  const scale = $derived<Colorscale>(c?.gene ? (c.gene.colorscale ?? 'Oryel') : (c?.colorscale ?? 'viridis'));

  function setScale(v: Colorscale) {
    if (!c) return;
    if (c.gene) plots.update({ gene: { ...c.gene, colorscale: v } });
    else plots.update({ colorscale: v });
  }

  // ---------------------------------------------------------------- gene search (var.table on the gene names)

  let q = $state('');
  let hits = $state<string[]>([]);
  let active = $state(0);
  let open = $state(false);
  let searchT: ReturnType<typeof setTimeout> | undefined;
  let seq = 0;

  function search(text: string) {
    q = text;
    clearTimeout(searchT);
    const t = text.trim();
    if (!t) {
      hits = [];
      open = false;
      return;
    }
    searchT = setTimeout(async () => {
      const n = ++seq;
      try {
        const page = await runtime.backend.call('var.table', { query: t, limit: 8, columns: [] });
        if (n !== seq) return;
        const lower = t.toLowerCase();
        const names = page.rows.map((r) => String(r[0]));
        // exact, then prefix matches first
        const rank = (g: string) => (g.toLowerCase() === lower ? 0 : g.toLowerCase().startsWith(lower) ? 1 : 2);
        hits = names.sort((a, b) => rank(a) - rank(b));
        active = 0;
        open = true;
      } catch {
        if (n === seq) hits = [];
      }
    }, 150);
  }

  function choose(gene: string) {
    plots.update({ gene: { gene, layer: c?.gene?.layer ?? null, colorscale: c?.gene?.colorscale ?? null } });
    q = '';
    hits = [];
    open = false;
  }

  function key(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' && hits.length) {
      e.preventDefault();
      open = true;
      active = (active + 1) % hits.length;
    } else if (e.key === 'ArrowUp' && hits.length) {
      e.preventDefault();
      active = (active - 1 + hits.length) % hits.length;
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (hits[active]) choose(hits[active]);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      open = false;
    }
  }

  onDestroy(() => clearTimeout(searchT));

  const fmtX = (v: number) => `×${v.toFixed(1)}`;
</script>

{#if !c}
  <p class="none">Result figure · no plot controls</p>
{:else}
  <form class="pc" aria-label="Plot controls" title={pseudotime.drawing ? 'Locked while drawing a path' : undefined} onsubmit={(e) => e.preventDefault()}>
    <strong class="head">Plot</strong>
    {#if pseudotime.drawing}
      <p class="drawlock" role="status"><Icon name="lock" size={14} />Locked while drawing · finish or abandon to change</p>
    {/if}
    <fieldset class="all" disabled={!!pseudotime.drawing}>

    <fieldset>
      <legend>Axes</legend>
      <label class="lab"
        >Data
        <select class="field" data-sc="field" value={c.data_key} onchange={(e) => plots.update({ data_key: e.currentTarget.value })}>
          {#each dataOpts as o (o.v)}<option value={o.v}>{o.label}</option>{/each}
        </select>
      </label>
      <div class="seg" role="radiogroup" aria-label="Dimensions">
        <button type="button" role="radio" data-sc="seg" aria-checked="false" disabled title="Not built yet">1D</button>
        <button type="button" role="radio" data-sc="seg" aria-checked="true" class="on">2D</button>
        <button type="button" role="radio" data-sc="seg" aria-checked="false" disabled title="Not built yet">3D</button>
      </div>
      <div class="two">
        <label class="lab"
          >X axis
          <select class="field" data-sc="field" value={c.selected_axes_1} onchange={(e) => plots.update({ selected_axes_1: e.currentTarget.value })}>
            {#each withCurrent(axisOpts, c.selected_axes_1) as o (o.v)}<option value={o.v}>{o.label}</option>{/each}
          </select>
        </label>
        <label class="lab"
          >Y axis
          <select class="field" data-sc="field" value={c.selected_axes_2} onchange={(e) => plots.update({ selected_axes_2: e.currentTarget.value })}>
            {#each withCurrent(axisOpts, c.selected_axes_2) as o (o.v)}<option value={o.v}>{o.label}</option>{/each}
          </select>
        </label>
      </div>
    </fieldset>

    <fieldset>
      <legend>Color</legend>
      <label class="lab"
        >Column
        <select
          class="field"
          data-sc="field"
          value={c.gene ? '\u0000gene' : (c.color ?? '')}
          onchange={(e) => {
            const v = e.currentTarget.value;
            if (v !== '\u0000gene') plots.update({ color: v || null, gene: null });
          }}
        >
          {#if c.gene}<option value={'\u0000gene'}>gene</option>{/if}
          <option value="">none</option>
          {#each columns as col (col)}<option value={col}>{col}</option>{/each}
        </select>
      </label>
      {#if c.gene}
        <div class="lab" role="group" aria-label="Gene">
          Gene
          <span class="chip">
            <span class="chiptext mono" title={c.gene.gene}>{c.gene.gene}</span>
            <button type="button" data-sc="btn-icon" class="chipx" aria-label="Clear gene {c.gene.gene}" title="Clear" onclick={() => plots.clearGene()}>
              <Icon name="x" size={14} />
            </button>
          </span>
        </div>
      {:else}
        <label class="lab"
          >Gene
          <span class="searchwrap">
            <input
              type="search"
              class="field search"
              data-sc="field"
              placeholder="Search genes, e.g. CD3E"
              autocomplete="off"
              role="combobox"
              aria-expanded={open && hits.length > 0}
              aria-controls="pc-genes"
              aria-autocomplete="list"
              value={q}
              oninput={(e) => search(e.currentTarget.value)}
              onkeydown={key}
              onblur={() => setTimeout(() => (open = false), 150)}
            />
            <Icon name="search" size={14} class="sicon" />
            {#if open && q.trim()}
              <div class="hits" id="pc-genes" role="listbox" aria-label="Genes">
                {#each hits as g, i (g)}
                  <button
                    type="button"
                    role="option"
                    data-sc="row"
                    class="hit mono"
                    aria-selected={i === active}
                    onpointerdown={(e) => e.preventDefault()}
                    onclick={() => choose(g)}>{g}</button
                  >
                {:else}
                  <span class="nohit">No match</span>
                {/each}
              </div>
            {/if}
          </span>
        </label>
      {/if}
      <div class="two">
        <label class="lab"
          >Layer
          <select
            class="field"
            data-sc="field"
            value={layer}
            disabled={!c.gene}
            title={c.gene ? undefined : 'For genes'}
            onchange={(e) => c.gene && plots.update({ gene: { ...c.gene, layer: e.currentTarget.value } })}
          >
            {#each layerOpts as o (o.v)}<option value={o.v}>{o.label}</option>{/each}
          </select>
        </label>
        <label class="lab"
          >Color scale
          <select
            class="field"
            data-sc="field"
            value={scale}
            disabled={!continuous}
            title={continuous ? undefined : 'For numbers and genes'}
            onchange={(e) => setScale(e.currentTarget.value as Colorscale)}
          >
            {#each COLORSCALES as v (v)}<option value={v}>{v}</option>{/each}
          </select>
        </label>
      </div>
    </fieldset>

    <fieldset>
      <legend>Size</legend>
      <label class="row"
        ><span class="rl">Marker size</span>
        <input type="range" min="0.1" max="5" step="0.1" value={c.marker_size} oninput={(e) => plots.update({ marker_size: Number(e.currentTarget.value) })} />
        <span class="val mono">{fmtX(c.marker_size)}</span></label
      >
      <label class="check"
        ><input type="checkbox" checked={c.emphasize_values} disabled={!continuous} title={continuous ? undefined : 'For numbers and genes'} onchange={(e) => plots.update({ emphasize_values: e.currentTarget.checked })} /> Emphasize expressing
        cells</label
      >
    </fieldset>

    <fieldset>
      <legend>Appearance</legend>
      <label class="row"
        ><span class="rl">Opacity</span>
        <input type="range" min="0" max="1" step="0.05" value={c.marker_opacity} oninput={(e) => plots.update({ marker_opacity: Number(e.currentTarget.value) })} />
        <span class="val mono">{c.marker_opacity.toFixed(2).replace(/0$/, '')}</span></label
      >
      <label class="check"><input type="checkbox" checked={c.aspect_equal} onchange={(e) => plots.update({ aspect_equal: e.currentTarget.checked })} /> Equal aspect</label>
      <label class="check"><input type="checkbox" checked={c.enable_hover_info} onchange={(e) => plots.update({ enable_hover_info: e.currentTarget.checked })} /> Hover info</label>
    </fieldset>
    </fieldset>
  </form>
{/if}

<style>
  .none {
    padding: var(--sc-s-4) var(--sc-s-3);
    color: var(--sc-muted);
  }
  .all {
    display: contents;
  }
  .drawlock {
    margin: 0;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    background: var(--sc-surface-sunk);
    border-radius: var(--sc-r-md);
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink);
  }
  .pc {
    box-sizing: border-box;
    width: 100%;
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-4);
    line-height: var(--sc-lh-snug);
  }
  .head {
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    letter-spacing: var(--sc-tracking-tight);
    min-height: var(--sc-h-md);
    display: flex;
    align-items: center;
  }
  fieldset {
    border: 0;
    margin: 0;
    padding: 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  legend {
    padding: 0 0 var(--sc-s-1);
    font-weight: var(--sc-fw-semibold);
  }
  .lab {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .lab select:disabled {
    background: var(--sc-surface-sunk);
    border-color: var(--sc-line);
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .two {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--sc-s-2);
  }
  .seg {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    box-sizing: border-box;
    height: var(--sc-h-md);
    border: 0;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: 1;
    cursor: pointer;
    background: var(--sc-surface);
    color: var(--sc-ink-2);
    font-weight: var(--sc-fw-medium);
  }
  .seg button + button {
    border-left: 1px solid var(--sc-line-strong);
  }
  .seg button:disabled {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .seg button.on {
    background: var(--sc-ink);
    color: var(--sc-on-accent);
    font-weight: var(--sc-fw-semibold);
  }
  .chip {
    position: relative;
    display: inline-flex;
    align-items: center;
    align-self: flex-start;
    box-sizing: border-box;
    height: var(--sc-h-sm);
    padding: 0 28px 0 var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface);
  }
  .chiptext {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 220px;
  }
  .chipx {
    position: absolute;
    right: var(--sc-s-1);
    top: 50%;
    margin-top: -10px;
    box-sizing: border-box;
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
  .searchwrap {
    position: relative;
    display: block;
  }
  .search {
    padding-left: 30px;
    box-sizing: border-box;
  }
  .searchwrap :global(.sicon) {
    position: absolute;
    left: 9px;
    top: 9px;
    pointer-events: none;
    color: var(--sc-muted);
  }
  .hits {
    position: absolute;
    z-index: 5;
    top: calc(100% + var(--sc-s-1));
    left: 0;
    right: 0;
    padding: var(--sc-s-1);
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
  }
  .hit {
    min-height: var(--sc-h-row);
    padding: 0 var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    text-align: left;
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink);
    cursor: pointer;
  }
  .hit[aria-selected='true'] {
    background: var(--sc-accent-soft);
  }
  .nohit {
    padding: var(--sc-s-1) var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
    color: var(--sc-muted);
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    color: var(--sc-ink-2);
  }
  .rl {
    width: 88px;
    flex: 0 0 auto;
  }
  .row input {
    flex: 1 1 auto;
    min-width: 0;
    accent-color: var(--sc-ink);
  }
  .val {
    min-width: 36px;
    text-align: right;
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink);
  }
  .check {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-row);
  }
  .check input {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--sc-ink);
  }
</style>
