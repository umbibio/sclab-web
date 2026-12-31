<!-- Inspector Plot tab (docs/contracts/plot-tab.md §3; earlier PlotControls.dc.html): the controls of the cell plot in
     view (the main plot or a colored tab; each keeps its own). Sections: Axes, Color (in 1D: Distribution), then
     "More options" (collapsed; "More options · 2 set" when anything inside differs from the default).
     Axes: segmented "Embedding | Metadata" (Embedding off without one: "No embedding yet"), then on Embedding the
     Basis, then Dimensions (1D | 2D | 3D; 3D only for an embedding with 3 components or more, else 1D and 2D keep
     their width, left-aligned). Such an embedding opens in 3D unless the user picked 2D for it; 1D stays 1D
     (plots.svelte.ts onBasis).
     Embedding: X and Y (in 3D X, Y and Z; picking another axis's component swaps the two); no scales. Metadata: X and Y
     columns, each with its Linear | Log | Log (x+1) beside it. 1D: the Variable (a component, a numeric obs column or
     a gene: search, then a removable chip with its layer).
     Color: segmented "Metadata | Gene". Metadata: Column (with "None"); a category: the "Labels on plot" switch (off
     over 40 categories, "40 categories at most"); a number: Color scale and Colormap. Gene: the gene search (then a
     removable chip), Layer, Color scale, Colormap and "Draw high values on top" (off until a gene is picked).
     Each side remembers its last values (plotTab.ts), so switching back restores them.
     1D instead of Color: Distribution (Group by; Histogram | Density with Bins, or grouped Violin | Strip; strips:
     Color by under the switch, "Group (leiden)", "None", then the 2D color list with a gene search, a numeric one with
     its Color scale and Colormap; violins: Split by under the switch, None then the other categorical columns, over 8
     values off).
     More options: Size (marker size, emphasize; not in 1D) and Appearance (opacity, equal aspect, hover info). Not
     built: Palette, outline and background (no such controls yet), Size column, Density contours, Plot size.
     Locked while a Guided Pseudotime path is drawn, so the path matches the plot (LayoutB drawing mode).
     At the top, the "Presets" menu (sclab dev76 plot presets: PresetsMenu), hidden when none applies. -->
<script lang="ts">
  import { GS_TEXT } from '../../geneSetSteps';
  import { scoreColumns } from '../../state/geneSetSteps.svelte';
  import { onDestroy } from 'svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { runtime } from '../../state/runtime.svelte';
  import {
    axisKey,
    basisName,
    BIN_OPTS,
    colorColumns,
    COLORSCALES,
    componentName,
    DIMS,
    dimsOf,
    distOf,
    embeddings,
    groupColumns,
    has3D,
    numericColumns,
    plots,
    scaleOfDist,
    splitOptions,
    stripColorNumeric,
    stripColorOf,
    stripColorOptions,
    varParts,
    type Colorscale,
  } from '../../state/plots.svelte';
  import { SCALES, type AxisScale } from '../../plot/scale';
  import { COLORMAP_FIELD, SCALE_FIELD, SCALE_LABEL } from '../../plot/scaleText';
  import Icon from '../Icon.svelte';
  import PresetsMenu from './PresetsMenu.svelte';
  import { pseudotime } from '../../state/pseudotime.svelte';
  import { geneLabels } from '../../state/geneLabels.svelte';
  import { geneSearch as geneFinder, type GeneHit } from '../../state/geneSearch.svelte';
  import GeneHitText from '../common/GeneHitText.svelte';
  import { geneHitName } from '../../state/geneLabels';
  import { nValues } from '../../state/genes';
  import { LABELS_TEXT, labelsOff } from '../../plot/catLabels';
  import { axesSideOf, colorSideOf, moreLabel, moreSetCount, PLOT_TAB_TEXT as T, withAxesSide, withColorSide, type AxesSide, type ColorSide } from '../../state/plotTab';

  const c = $derived(plots.shownControls);
  const s = $derived(dataset.summary);
  const meta = $derived(c?.data_key === 'metadata');
  const emb = $derived(embeddings(s));
  /** the Embedding side's Basis: the embeddings (and the one shown, if it is gone) */
  const basisOpts = $derived.by(() => {
    const opts = emb.map((o) => ({ v: o.key, label: basisName(o.key) }));
    if (c && !meta && !opts.some((o) => o.v === c.data_key)) opts.push({ v: c.data_key, label: basisName(c.data_key) });
    return opts;
  });
  const AXES_SIDES: [AxesSide, string][] = [['embedding', T.embedding], ['metadata', T.metadata]];
  const COLOR_SIDES: [ColorSide, string][] = [['metadata', T.metadata], ['gene', T.gene]];
  /** each side remembers its last values (plotTab.ts): the memory of the plot in view */
  const sides = $derived(plots.shownSides);
  const axesSide = $derived(c ? axesSideOf(c) : 'embedding');
  const colorSide = $derived(c ? colorSideOf(c, sides) : 'metadata');
  function pickAxes(side: AxesSide) {
    if (!c) return;
    const r = withAxesSide(c, side, sides, s);
    plots.setSides(r.mem, r.controls);
  }
  function pickColor(side: ColorSide) {
    if (!c) return;
    const r = withColorSide(c, side, sides);
    plots.setSides(r.mem, r.controls);
  }
  /** × on the gene chip: the plot goes back to its column, the Gene side stays with its search */
  function clearGene() {
    if (!c) return;
    plots.setSides({ ...sides, geneSide: { color: c.color } });
    plots.clearGene();
  }
  /** "Labels on plot" is off over 40 categories ('' = on) */
  const labelsWhy = $derived(c?.color ? labelsOff(nValues(s, c.color)) : '');
  /** "More options": collapsed to start (plots.moreOpen); its header counts what differs from the default */
  const moreOpen = $derived(plots.moreOpen);
  const axisOpts = $derived.by(() => {
    if (!c) return [];
    if (meta) return numericColumns(s).map((v) => ({ v, label: v }));
    const width = emb.find((o) => o.key === c.data_key)?.width ?? 2;
    return Array.from({ length: width }, (_, i) => ({ v: axisKey(c.data_key, i), label: componentName(c.data_key, i) }));
  });
  /** the three 3D selects are too narrow for "UMAP 3D 1": the embedding is named once, over them, and their options
   *  are its component numbers (PCA keeps "PC1") */
  const embName = $derived(c ? basisName(c.data_key) : '');
  const axis3Opts = $derived(axisOpts.map((o, i) => ({ v: o.v, label: /^PC\d+$/.test(o.label) ? o.label : String(i + 1) })));
  const dims = $derived(c ? dimsOf(c, s) : '2D');
  /** no 3D option where the data can't show it */
  const dimOpts = $derived(c && has3D(s, c.data_key) ? DIMS : DIMS.filter((d) => d !== '3D'));
  const ax3 = $derived(c ? [c.selected_axes_1, c.selected_axes_2, c.selected_axes_3] : []);
  const dist = $derived(c ? distOf(c, s) : null);
  const gene1 = $derived(dist && varParts(dist.v)?.t === 'gene' ? varParts(dist.v)!.name : '');
  const var1Opts = $derived.by(() => {
    if (!c) return [];
    const comps = meta ? [] : axisOpts.map((o) => ({ v: `comp:${o.v}`, label: o.label }));
    return [...(gene1 ? [{ v: `gene:${gene1}`, label: 'gene' }] : []), ...comps, ...numericColumns(s).map((v) => ({ v: `obs:${v}`, label: v }))];
  });
  const groupOpts = $derived([{ v: '', label: 'none' }, ...groupColumns(s).map((v) => ({ v, label: v }))]);
  const grouped = $derived(!!dist?.group);
  const shapes = $derived<[string, string][]>(grouped ? [['violin', 'Violin'], ['strip', 'Strip']] : [['hist', 'Histogram'], ['density', 'Density']]);
  const shapeNow = $derived(grouped ? dist?.gkind : dist?.hist);
  function pickShape(v: string) {
    if (grouped) plots.setDist({ gkind: v as 'violin' | 'strip' });
    else plots.setDist({ hist: v as 'hist' | 'density' });
  }
  const withCurrent = (opts: { v: string; label: string }[], v: string) => (v && !opts.some((o) => o.v === v) ? [...opts, { v, label: v }] : opts);

  /** Gene Set Scores' columns (enrichment-mock.md "Plot tab"): a "Gene sets" group after the other columns */
  const gsCols = $derived(scoreColumns().filter((g) => columns.includes(g.col)));
  const gsLabels = $derived(Object.fromEntries(gsCols.map((g) => [g.col, g.label])));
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

  // ---------------------------------------------------------------- gene search (geneSearch.svelte: id, symbol, description)

  /** which gene search is typed in: the 1D Variable's or the strips' Color by */
  let target = $state<'var' | 'color'>('var');
  let q = $state('');
  let hits = $state<GeneHit[]>([]);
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
        const found = await geneFinder.search(t);
        if (n !== seq) return;
        hits = found;
        active = 0;
        open = true;
      } catch {
        if (n === seq) hits = [];
      }
    }, 150);
  }

  function choose(gene: string) {
    if (dims === '1D' && target === 'color') plots.setDist({ color: `gene:${gene}` });
    else if (dims === '1D') plots.setDist({ v: `gene:${gene}` });
    else plots.update({ gene: { gene, layer: c?.gene?.layer ?? null, colorscale: c?.gene?.colorscale ?? null } });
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
      if (hits[active]) choose(hits[active].id);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      open = false;
    }
  }

  onDestroy(() => clearTimeout(searchT));

  const fmtX = (v: number) => `×${v.toFixed(1)}`;
  const moreN = $derived(c ? moreSetCount(c, dims) : 0);
  /** 1D: the variable's scale (a component has none) */
  const distScale = $derived(dist && varParts(dist.v)?.t !== 'comp' ? scaleOfDist(dist) : null);
  /** strips: the Color by */
  const strips = $derived(grouped && dist?.gkind === 'strip');
  const stripBy = $derived(dist ? stripColorOf(dist) : 'group');
  const stripOpts = $derived(dist ? stripColorOptions(s, dist) : []);
  const stripGene = $derived(stripBy.startsWith('gene:') ? stripBy.slice(5) : '');
  const stripNum = $derived(!!dist && stripColorNumeric(s, dist));
  /** violins: the Split by */
  const violins = $derived(grouped && dist?.gkind === 'violin');
  const splitOpts = $derived(dist ? splitOptions(s, dist.group) : []);
  const stripMap = $derived<Colorscale>(dist?.colormap ?? (stripGene ? 'Oryel' : 'viridis'));
</script>

{#snippet scaleSeg(label: string, name: string, value: AxisScale, pick: (v: AxisScale) => void, off = false, beside = false)}
  <div class="scalefield" class:beside-seg={beside}>
    {#if beside}
      <div class="seg sm" role="radiogroup" aria-label={label} data-scale={name}>
        {#each SCALES as v (v)}
          <button type="button" role="radio" data-sc="seg" aria-checked={value === v} class:on={value === v} onclick={() => pick(v)}>{SCALE_LABEL[v]}</button>
        {/each}
      </div>
    {:else}
      <span class="slab" id="pc-{name}">{label}</span>
      <div class="seg sm" role="radiogroup" aria-labelledby="pc-{name}" data-scale={name}>
        {#each SCALES as v (v)}
          <button type="button" role="radio" data-sc="seg" aria-checked={value === v} class:on={value === v} disabled={off} onclick={() => pick(v)}>{SCALE_LABEL[v]}</button>
        {/each}
      </div>
    {/if}
  </div>
{/snippet}

{#snippet colormap(off = false)}
  <label class="lab"
    >{COLORMAP_FIELD}
    <select
      name="plot-scale"
      class="field"
      data-sc="field"
      value={scale}
      disabled={off || !continuous}
      title={off ? 'For genes' : continuous ? undefined : 'For numbers and genes'}
      onchange={(e) => setScale(e.currentTarget.value as Colorscale)}
    >
      {#each COLORSCALES as v (v)}<option value={v}>{v}</option>{/each}
    </select>
  </label>
{/snippet}

{#snippet geneSearch(which: 'var' | 'color' = 'var')}
        <label class="lab"
          >Gene
          <span class="searchwrap">
            <input
              name={which === 'color' ? 'plot-dist-color-gene' : 'plot-gene-search'}
              type="search"
              class="field search"
              data-sc="field"
              placeholder="Search genes, e.g. CD3E"
              autocomplete="off"
              role="combobox"
              aria-expanded={target === which && open && hits.length > 0}
              aria-controls="pc-genes-{which}"
              aria-autocomplete="list"
              value={target === which ? q : ''}
              oninput={(e) => {
                target = which;
                search(e.currentTarget.value);
              }}
              onkeydown={key}
              onblur={() => setTimeout(() => (open = false), 150)}
            />
            <Icon name="search" size={14} class="sicon" />
            {#if target === which && open && q.trim()}
              <div class="hits" id="pc-genes-{which}" role="listbox" aria-label="Genes">
                {#each hits as g, i (g.id)}
                  <button
                    type="button"
                    role="option"
                    data-sc="row"
                    class="hit"
                    aria-selected={i === active}
                    onpointerdown={(e) => e.preventDefault()}
                    aria-label={geneHitName(g) ?? undefined}
                    onclick={() => choose(g.id)}><GeneHitText hit={g} /></button
                  >
                {:else}
                  <span class="nohit">No match</span>
                {/each}
              </div>
            {/if}
          </span>
        </label>
{/snippet}

{#if !c}
  <p class="none">Result figure · no plot controls</p>
{:else}
  <form class="pc" aria-label="Plot controls" title={pseudotime.drawing ? 'Locked while drawing a path' : undefined} onsubmit={(e) => e.preventDefault()}>
    <strong class="head">Plot</strong>
    {#if pseudotime.drawing}
      <p class="drawlock" role="status"><Icon name="lock" size={14} />Locked while drawing · finish or abandon to change</p>
    {/if}
    <fieldset class="all" disabled={!!pseudotime.drawing}>
    <PresetsMenu />

    <fieldset>
      <legend>{T.axes}</legend>
      <div class="seg two-seg" role="radiogroup" aria-label={T.axes}>
        {#each AXES_SIDES as [v, label] (v)}
          {@const off = v === 'embedding' && !emb.length && meta}
          <button
            type="button"
            role="radio"
            data-sc="seg"
            data-side={v}
            aria-checked={axesSide === v}
            aria-disabled={off}
            title={off ? T.noEmbedding : undefined}
            class:on={axesSide === v}
            class:off
            onclick={() => !off && pickAxes(v)}>{label}</button
          >
        {/each}
      </div>
      {#if !meta}
        <label class="lab"
          >{T.basis}
          <select name="plot-data" class="field" data-sc="field" value={c.data_key} onchange={(e) => plots.update({ data_key: e.currentTarget.value })}>
            {#each basisOpts as o (o.v)}<option value={o.v}>{o.label}</option>{/each}
          </select>
        </label>
      {/if}
      <div class="seg" class:no3d={dimOpts.length < DIMS.length} role="radiogroup" aria-label="Dimensions">
        {#each dimOpts as d (d)}
          <button type="button" role="radio" data-sc="seg" aria-checked={dims === d} class:on={dims === d} onclick={() => plots.pickDims(d)}>{d}</button>
        {/each}
      </div>
      {#if dims === '3D'}
        <div class="lab" role="group" aria-label={embName}>
          {embName}
          <div class="three">
            {#each ['X axis', 'Y axis', 'Z axis'] as label, i (label)}
              <label class="lab"
                >{label}
                <select name="plot-axis3-{i}" class="field" data-sc="field" value={ax3[i]} onchange={(e) => plots.setAxis3(i as 0 | 1 | 2, e.currentTarget.value)}>
                  {#each withCurrent(axis3Opts, ax3[i]) as o (o.v)}<option value={o.v}>{o.label}</option>{/each}
                </select>
              </label>
            {/each}
          </div>
        </div>
      {:else if dims === '1D' && dist}
        <label class="lab"
          >Variable
          <select
            name="plot-dist"
            class="field"
            data-sc="field"
            value={dist.v}
            onchange={(e) => {
              const v = e.currentTarget.value;
              if (!v.startsWith('gene:')) plots.setDist({ v });
            }}
          >
            {#each withCurrent(var1Opts, dist.v) as o (o.v)}<option value={o.v}>{o.label}</option>{/each}
          </select>
        </label>
        {#if gene1}
          <div class="lab" role="group" aria-label="Gene">
            Gene
            <span class="chip">
              <span class="chiptext" class:mono={geneLabels.keepMono(gene1)} title={geneLabels.tip(gene1)}>{geneLabels.short(gene1)}</span>
              <button type="button" data-sc="btn-icon" class="chipx" aria-label="Clear gene {geneLabels.short(gene1)}" title="Clear" onclick={() => plots.setDist({ v: '', layer: null })}>
                <Icon name="x" size={14} />
              </button>
            </span>
          </div>
          <label class="lab"
            >Layer
            <select name="plot-dist-layer" class="field" data-sc="field" value={dist.layer ?? defaultLayer} onchange={(e) => plots.setDist({ layer: e.currentTarget.value })}>
              {#each layerOpts as o (o.v)}<option value={o.v}>{o.label}</option>{/each}
            </select>
          </label>
        {:else}
          {@render geneSearch()}
        {/if}
      {:else if meta}
        <!-- metadata: each column with its scale beside it -->
        {#each [1, 2] as const as k (k)}
          {@const key = k === 1 ? c.selected_axes_1 : c.selected_axes_2}
          {@const sc = k === 1 ? c.scale_1 : c.scale_2}
          <div class="lab">
            <span id="pc-axis-{k}-l">{k === 1 ? 'X axis' : 'Y axis'}</span>
            <div class="beside">
              <select
                aria-labelledby="pc-axis-{k}-l"
                name="plot-axis-{k}"
                class="field"
                data-sc="field"
                value={key}
                onchange={(e) => plots.update(k === 1 ? { selected_axes_1: e.currentTarget.value } : { selected_axes_2: e.currentTarget.value })}
              >
                {#each withCurrent(axisOpts, key) as o (o.v)}<option value={o.v}>{o.label}</option>{/each}
              </select>
              {@render scaleSeg(k === 1 ? SCALE_FIELD.x : SCALE_FIELD.y, k === 1 ? 'scale-x' : 'scale-y', sc, (v) => plots.update(k === 1 ? { scale_1: v } : { scale_2: v }), false, true)}
            </div>
          </div>
        {/each}
      {:else}
      <div class="two">
        <label class="lab"
          >X axis
          <select name="plot-axis-1" class="field" data-sc="field" value={c.selected_axes_1} onchange={(e) => plots.update({ selected_axes_1: e.currentTarget.value })}>
            {#each withCurrent(axisOpts, c.selected_axes_1) as o (o.v)}<option value={o.v}>{o.label}</option>{/each}
          </select>
        </label>
        <label class="lab"
          >Y axis
          <select name="plot-axis-2" class="field" data-sc="field" value={c.selected_axes_2} onchange={(e) => plots.update({ selected_axes_2: e.currentTarget.value })}>
            {#each withCurrent(axisOpts, c.selected_axes_2) as o (o.v)}<option value={o.v}>{o.label}</option>{/each}
          </select>
        </label>
      </div>
      {/if}
    </fieldset>

    {#if dims === '1D' && dist}
    <fieldset>
      <legend>Distribution</legend>
      <label class="lab"
        >Group by
        <select name="plot-dist-group" class="field" data-sc="field" value={dist.group ?? ''} onchange={(e) => plots.setDist({ group: e.currentTarget.value || null })}>
          {#each groupOpts as o (o.v)}<option value={o.v}>{o.label}</option>{/each}
        </select>
      </label>
      <div class="seg two-seg" role="radiogroup" aria-label={grouped ? 'Group shape' : 'Distribution shape'}>
        {#each shapes as [v, label] (v)}
          <button type="button" role="radio" data-sc="seg" aria-checked={shapeNow === v} class:on={shapeNow === v} onclick={() => pickShape(v)}>{label}</button>
        {/each}
      </div>
      {#if violins}
        <label class="lab"
          >Split by
          <select name="plot-dist-split" class="field" data-sc="field" value={dist.split ?? ''} onchange={(e) => plots.setDist({ split: e.currentTarget.value || null })}>
            {#each splitOpts as o (o.v)}<option value={o.v} disabled={!!o.off} title={o.off || undefined}>{o.label}</option>{/each}
          </select>
        </label>
      {/if}
      {#if strips}
        <label class="lab"
          >Color by
          <select
            name="plot-dist-color"
            class="field"
            data-sc="field"
            value={stripBy}
            onchange={(e) => {
              const v = e.currentTarget.value;
              if (!v.startsWith('gene:')) plots.setDist({ color: v });
            }}
          >
            {#each stripOpts as o (o.v)}<option value={o.v}>{o.label}</option>{/each}
          </select>
        </label>
        {#if stripGene}
          <div class="lab" role="group" aria-label="Gene">
            Gene
            <span class="chip">
              <span class="chiptext" class:mono={geneLabels.keepMono(stripGene)} title={geneLabels.tip(stripGene)}>{geneLabels.short(stripGene)}</span>
              <button type="button" data-sc="btn-icon" class="chipx" aria-label="Clear gene {geneLabels.short(stripGene)}" title="Clear" onclick={() => plots.setDist({ color: 'group', color_layer: null })}>
                <Icon name="x" size={14} />
              </button>
            </span>
          </div>
          <label class="lab"
            >Layer
            <select name="plot-dist-color-layer" class="field" data-sc="field" value={dist.color_layer ?? defaultLayer} onchange={(e) => plots.setDist({ color_layer: e.currentTarget.value })}>
              {#each layerOpts as o (o.v)}<option value={o.v}>{o.label}</option>{/each}
            </select>
          </label>
        {:else}
          {@render geneSearch('color')}
        {/if}
        {#if stripNum}
          {@render scaleSeg(SCALE_FIELD.color, 'scale-dist-color', dist.color_scale ?? 'linear', (v) => plots.setDist({ color_scale: v }))}
          <label class="lab"
            >{COLORMAP_FIELD}
            <select name="plot-dist-colormap" class="field" data-sc="field" value={stripMap} onchange={(e) => plots.setDist({ colormap: e.currentTarget.value as Colorscale })}>
              {#each COLORSCALES as v (v)}<option value={v}>{v}</option>{/each}
            </select>
          </label>
        {/if}
      {/if}
      {#if distScale}
        {@render scaleSeg(SCALE_FIELD.dist, 'scale-dist', distScale, (v) => plots.setDist({ scale: v }))}
      {/if}
      {#if !grouped && dist.hist === 'hist'}
        <label class="lab"
          >Bins
          <select name="plot-dist-bins" class="field" data-sc="field" value={dist.bins} onchange={(e) => plots.setDist({ bins: e.currentTarget.value })}>
            {#each BIN_OPTS as v (v)}<option value={v}>{v}</option>{/each}
          </select>
        </label>
      {/if}
    </fieldset>
    {:else}
    <fieldset>
      <legend>{T.color}</legend>
      <div class="seg two-seg" role="radiogroup" aria-label={T.color}>
        {#each COLOR_SIDES as [v, label] (v)}
          <button type="button" role="radio" data-sc="seg" data-side={v} aria-checked={colorSide === v} class:on={colorSide === v} onclick={() => pickColor(v)}>{label}</button>
        {/each}
      </div>
      {#if colorSide === 'metadata'}
        <label class="lab"
          >{T.column}
          <select name="plot-color" class="field" data-sc="field" value={c.color ?? ''} onchange={(e) => plots.update({ color: e.currentTarget.value || null, gene: null })}>
            <option value="">{T.none}</option>
            {#if gsCols.length}
              <!-- Gene sets' columns in their own group, "% Mitochondrial · pct_counts_gene_set_Mitochondrial" -->
              <optgroup label={GS_TEXT.columnsGroup}>
                {#each columns.filter((col) => !gsLabels[col]) as col (col)}<option value={col}>{col}</option>{/each}
              </optgroup>
              <optgroup label={GS_TEXT.colorGroup}>
                {#each gsCols as g (g.col)}<option value={g.col}>{g.label} · {g.col}</option>{/each}
              </optgroup>
            {:else}
              {#each columns as col (col)}<option value={col}>{col}</option>{/each}
            {/if}
          </select>
        </label>
        {#if c.color && colorKind && !continuous}
          <button
            type="button"
            role="switch"
            class="sw"
            class:on={c.labels_on_plot && !labelsWhy}
            aria-checked={c.labels_on_plot && !labelsWhy}
            aria-disabled={!!labelsWhy}
            title={labelsWhy || undefined}
            data-labels-switch
            onclick={() => !labelsWhy && plots.update({ labels_on_plot: !c.labels_on_plot })}
          >
            <span class="track" aria-hidden="true"><span class="knob"></span></span>
            <span class="swl">{LABELS_TEXT.field}</span>
          </button>
        {:else if continuous}
          {@render scaleSeg(SCALE_FIELD.color, 'scale-color', c.scale_color, (v) => plots.update({ scale_color: v }))}
          {@render colormap()}
        {/if}
      {:else}
        {#if c.gene}
          <div class="lab" role="group" aria-label="Gene">
            Gene
            <span class="chip">
              <span class="chiptext" class:mono={geneLabels.keepMono(c.gene.gene)} title={geneLabels.tip(c.gene.gene)}>{geneLabels.short(c.gene.gene)}</span>
              <button type="button" data-sc="btn-icon" class="chipx" aria-label="Clear gene {geneLabels.short(c.gene.gene)}" title="Clear" onclick={clearGene}>
                <Icon name="x" size={14} />
              </button>
            </span>
          </div>
        {:else}
          {@render geneSearch()}
        {/if}
        <label class="lab"
          >Layer
          <select
            name="plot-layer"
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
        {@render scaleSeg(SCALE_FIELD.color, 'scale-color', c.scale_color, (v) => plots.update({ scale_color: v }), !c.gene)}
        {@render colormap(!c.gene)}
        <button
          type="button"
          role="switch"
          class="sw"
          class:on={c.high_on_top}
          aria-checked={c.high_on_top}
          aria-disabled={!c.gene}
          title={c.gene ? undefined : 'For genes'}
          data-high-switch
          onclick={() => c.gene && plots.update({ high_on_top: !c.high_on_top })}
        >
          <span class="track" aria-hidden="true"><span class="knob"></span></span>
          <span class="swl">{T.highOnTop}</span>
        </button>
      {/if}
    </fieldset>

    {/if}

    <div class="more" role="group" aria-label={T.more}>
      <button type="button" class="morebtn" aria-expanded={moreOpen} onclick={() => (plots.moreOpen = !plots.moreOpen)}>
        <Icon name={moreOpen ? 'chevron-down' : 'chevron-right'} size={14} />
        {moreLabel(moreN)}
      </button>
      {#if moreOpen}
        {#if dims !== '1D'}
        <fieldset>
          <legend>{T.size}</legend>
          <label class="row"
            ><span class="rl">Marker size</span>
            <input name="plot-marker-size" type="range" min="0.1" max="5" step="0.1" value={c.marker_size} oninput={(e) => plots.update({ marker_size: Number(e.currentTarget.value) })} />
            <span class="val mono">{fmtX(c.marker_size)}</span></label
          >
          <label class="check"
            ><input name="plot-emphasize" type="checkbox" checked={c.emphasize_values} disabled={!continuous} title={continuous ? undefined : 'For numbers and genes'} onchange={(e) => plots.update({ emphasize_values: e.currentTarget.checked })} /> Emphasize expressing
            cells</label
          >
        </fieldset>
        {/if}

        <fieldset>
          <legend>{T.appearance}</legend>
          <label class="row"
            ><span class="rl">Opacity</span>
            <input name="plot-opacity" type="range" min="0" max="1" step="0.05" value={c.marker_opacity} oninput={(e) => plots.update({ marker_opacity: Number(e.currentTarget.value) })} />
            <span class="val mono">{c.marker_opacity.toFixed(2).replace(/0$/, '')}</span></label
          >
          <label class="check"><input name="plot-equal-aspect" type="checkbox" checked={c.aspect_equal} onchange={(e) => plots.update({ aspect_equal: e.currentTarget.checked })} /> Equal aspect</label>
          <label class="check"><input name="plot-hover-info" type="checkbox" checked={c.enable_hover_info} onchange={(e) => plots.update({ enable_hover_info: e.currentTarget.checked })} /> Hover info</label>
        </fieldset>
      {/if}
    </div>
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
  .seg button:disabled,
  .seg button.off {
    background: var(--sc-surface-2, var(--sc-surface-sunk));
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .seg.two-seg {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  /* Dimensions without 3D: the outline ends after 2D, at two thirds; 1D and 2D keep a third each (2px: the outline) */
  .seg.no3d {
    box-sizing: border-box;
    width: calc((100% - 2px) * 2 / 3 + 2px);
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .scalefield {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    margin-top: calc(-1 * var(--sc-s-1));
  }
  .slab {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-muted);
  }
  .seg.sm button {
    height: var(--sc-h-sm);
    font-size: var(--sc-fs-sm);
    white-space: nowrap;
  }
  .three {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: var(--sc-s-2);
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
    display: flex;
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
  /* a metadata axis: the column, its scale beside it */
  .beside {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-width: 0;
  }
  .beside select {
    flex: 1 1 auto;
    min-width: 0;
  }
  .scalefield.beside-seg {
    flex: 0 0 auto;
    margin-top: 0;
  }
  .seg.sm button:disabled {
    background: var(--sc-surface-2, var(--sc-surface-sunk));
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .beside-seg .seg.sm {
    grid-template-columns: auto auto auto;
  }
  .beside-seg .seg.sm button {
    padding: 0 var(--sc-s-2);
  }
  /* switches (Settings › General's) */
  .sw {
    display: inline-flex;
    align-items: center;
    align-self: flex-start;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-row);
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: var(--sc-ink-2);
    cursor: pointer;
  }
  .sw[aria-disabled='true'] {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .swl {
    font-weight: var(--sc-fw-medium);
  }
  .track {
    position: relative;
    display: block;
    flex: 0 0 auto;
    width: 26px;
    height: 16px;
    box-sizing: border-box;
    border-radius: 3px;
    border: 1px solid var(--sc-field, var(--sc-line-strong));
    background: var(--sc-surface);
  }
  .knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 10px;
    height: 10px;
    border-radius: 2px;
    background: var(--sc-field, var(--sc-line-strong));
  }
  .sw.on .track {
    border-color: var(--sc-ink);
    background: var(--sc-ink);
  }
  .sw.on .knob {
    left: 12px;
    background: var(--sc-surface);
  }
  /* "More options" (as the Preprocess panel's): collapsed, then Size and Appearance */
  .more {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-4);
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
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
    color: var(--sc-ink);
    cursor: pointer;
  }
  .morebtn:hover {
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
