<!-- Guided Pseudotime's panel (StepPanel.dc.html `pseudotime`, `ptItems`; docs/contracts/guided-pseudotime-stages.md):
     three sections, Cells · Order · Fit (Start ends Fit), each a collapsible with a header (chevron and name; all open
     by default). Collapsed, a section shows a one-line status; a section that blocks Run shows its reason there in
     amber, open or not.
     Cells: "Cells from" (sclab's categorical/text obs columns, "(all cells)" first) and "Categories" (checkboxes
     "<category> · <count>"; from 4, the "3 of 12" count and "All · None", as on Fit and Start categories).
     Order: Method Draw | Auto, Embedding, Components (one select per axis, "Component X", "Component Y"; picking one the
     other select holds swaps the two; Auto may add more), Filter by distance, and in Draw the path row ("Draw path",
     "Redraw" once a path exists, and its line). Locked while drawing.
     Order · Auto method (HANDOFF "Order · Auto method"): Auto method Polar | Principal curve under Method; Principal
     curve: Shape Closed | Open, "Search components" chips (Open: "Components"), Fit subset by / Fit categories, and for
     Open Start at / Start categories; after a run, the result block with Show curve (the curve over the main plot).
     Previews (HANDOFF "Previews"): Cells' header status shows while open once a column is chosen; Order ends with
     "Preview order" ("about 3 s" for Principal curve; "Update preview" once out of date) and the preview's block
     ("Curve through N cells", Show curve, Color by order, "Out of date"); a run's block replaces it while valid. Fit:
     "Preview fits" after Key added, its summary ("9 of 16 components used · min SNR 0.30") under it.
     Fit: Fit on (a non-PCA embedding: "Fit on UMAP · distances not preserved"), Roughness, SNR, Key added, then Start
     (StartControls). Locked while a step runs and in view only.
     Cells from selection (HANDOFF "Cells from selection"; StepPanel.dc.html snapBlock): "Source" Category | Selection at
     the top of Cells, and "Fit subset" Category | Selection above Fit subset by (Principal curve). Selection hides the
     category controls and shows the snapshot: "Use current selection · N cells" (no selection: "No selection · Open
     Select"), else a card "2,340 cells · total_counts ≥ 500 · lasso on UMAP" with as code | as mask and ×, the mask
     note, "Selection changed · Update from selection", then the help line and the reason. -->
<script lang="ts">
  import { fmtCount } from '../../nb';
  import { CHECK_ALL_FROM, CHECK_ALL_TEXT } from '../../checkAll';
  import type { ParamSchema } from '../../backend';
  import { basisName, componentName, embeddings, widthOf } from '../../state/plots.svelte';
  import { PCA_TEXT, repList } from '../../pcs';
  import { dataset } from '../../state/dataset.svelte';
  import { MASK_NOTE, snapText, type GpSnap, type GpSub } from '../../state/gpSelection';
  import { DIMS_REASONS, pseudotime, SECTIONS, type Section } from '../../state/pseudotime.svelte';
  import { selection } from '../../state/selection.svelte';
  import { steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import Icon from '../Icon.svelte';
  import AllNone from './AllNone.svelte';
  import ParamField from './ParamField.svelte';
  import StartControls from './StartControls.svelte';

  let { key }: { key: string } = $props();

  const panel = $derived(steps.panels[key]);
  const schema = $derived(steps.schema(key));
  const vals = $derived(steps.values[key] ?? {});
  const param = (name: string): ParamSchema | undefined => schema?.params.find((p) => p.name === name);
  const locked = $derived(steps.busy || ui.viewOnly);
  const lockWhy = $derived(pseudotime.lockReason());
  const why = $derived(pseudotime.sections(key));
  const drawingHere = $derived(pseudotime.drawing?.key === key);

  const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
  const fmtN = (n: number) => Math.round(n).toLocaleString('en-US');

  // ---- Cells
  const cellsKey = $derived(pseudotime.cellsKey(key));
  const columnOptions = $derived(
    ((panel?.params.cells_key?.options ?? []) as [string, unknown][]).map(([l, v]): [string, string | null] =>
      v == null ? ['(all cells)', null] : [l, String(v)],
    ),
  );
  const columnIndex = $derived(columnOptions.findIndex(([, v]) => v === cellsKey));
  const categories = $derived(((panel?.params.cells_values?.options ?? []) as [string, unknown][]).map(([l, v]) => ({ label: l, value: v })));
  const kept = $derived(pseudotime.cellsValues(key));
  const checksOf = (cats: { value: unknown }[], on: unknown[], disabled: boolean) => cats.map((c) => ({ on: on.some((k) => same(k, c.value)), disabled }));
  const counts = $derived(pseudotime.countsOf(cellsKey));
  function toggleCat(v: unknown, on: boolean) {
    pseudotime.setCellsValues(
      key,
      categories.map((c) => c.value).filter((x) => (same(x, v) ? on : kept.some((k) => same(k, x)))),
    );
  }

  // ---- Cells from selection: the sources, snapshots and the current selection
  const cellsSel = $derived(pseudotime.srcOf(key, 'cells') === 'selection');
  const fitSel = $derived(pseudotime.srcOf(key, 'order_fit') === 'selection');
  const selNow = $derived(selection.current);
  const SRC_LABELS: [string, string][] = [
    ['Category', 'category'],
    ['Selection', 'selection'],
  ];

  // ---- Order
  const mode = $derived(pseudotime.mode(key));
  const orderLock = $derived(pseudotime.orderLock(key));
  const orderOff = $derived(!!orderLock);
  const rep = $derived(pseudotime.orderRep(key));
  const dims = $derived(pseudotime.orderDims(key));
  /** embeddings to order on (2 columns at least), the current one kept when sclab's options lack it */
  const reps = $derived.by(() => {
    // not Guided Pseudotime's own outputs (<key>_path, <key>_path_derivative): they aren't embeddings to order on
    const e = embeddings(dataset.summary).filter((o) => !/_path(_derivative)?$/.test(o.key) || o.key === rep);
    return rep && !e.some((o) => o.key === rep) ? [...e, { key: rep, width: 0 }] : e;
  });
  // PC subsets saved: "PCA · all 30" first, then each (docs/contracts/pca-tools.md)
  const pcSaved = $derived(!!dataset.summary?.pc_subsets?.length);
  const pcN = $derived(widthOf(dataset.summary, 'X_pca'));
  /** a subset of an older PCA */
  const staleRep = (k: string) => !!dataset.summary?.pc_subsets?.some((s) => s.key === k && s.stale);
  const repOptions = $derived(repList(reps.map((o) => o.key), pcN, pcSaved, basisName, staleRep));
  const width = $derived(reps.find((o) => o.key === rep)?.width ?? 0);
  const comps = $derived(Array.from({ length: Math.max(width, ...dims.map((d) => d + 1)) }, (_, i) => i));
  const dimsWarn = $derived(DIMS_REASONS.has(why.order) ? why.order : '');
  // Auto method (sclab dev44+: the panel has order_auto)
  const hasAuto = $derived(!!panel?.params.order_auto);
  const autoM = $derived(pseudotime.autoMethod(key));
  const principal = $derived(pseudotime.isPrincipal(key));
  const openShape = $derived(pseudotime.isOpenShape(key));
  const startNote = $derived(openShape && !!pseudotime.startNote[key]);
  const chips = $derived(pseudotime.searchable(rep));
  const HELP = {
    order_fit: 'Cells used to fit the curve · all selected cells get an order',
    root: 'Sets the direction only · these cells come first',
  } as const;
  /** Fit subset by / Fit categories (`order_fit`) and Start at / Start categories (`root`): a column ("None" first; one
   *  not in the data keeps its name), its categories with counts, the help line and the reasons under each */
  function subsetOf(prefix: 'order_fit' | 'root') {
    const col = pseudotime.subsetKey(key, prefix);
    const ks = panel?.params[`${prefix}_key`];
    const vs = panel?.params[`${prefix}_values`];
    const options = ((ks?.options ?? []) as [string, unknown][]).map(([l, v]): [string, string | null] => (v == null ? ['None', null] : [l, String(v)]));
    if (col && !options.some(([, v]) => v === col)) options.push([col, col]);
    const cats = ((vs?.options ?? []) as [string, unknown][]).map(([l, v]) => ({ label: l, value: v }));
    const shown = !!col && !!vs?.visible && cats.length > 0;
    const fitting = prefix === 'order_fit';
    const r = why.order;
    const few = fitting && r.startsWith('Principal curve needs at least') ? r : '';
    const keyWhy = r.startsWith(fitting ? "Fit subset by '" : "Start at '") ? r : '';
    const valsWhy = r.startsWith(fitting ? "Fit categories '" : "Start categories '") ? r : '';
    return {
      prefix,
      keyLabel: fitting ? 'Fit subset by' : 'Start at',
      valsLabel: fitting ? 'Fit categories' : 'Start categories',
      options,
      index: options.findIndex(([, v]) => v === col),
      cats,
      kept: pseudotime.subsetValues(key, prefix),
      counts: pseudotime.countsOf(shown ? col : null),
      shown,
      keyWarn: keyWhy || (shown ? '' : few),
      valsWarn: valsWhy || few,
      help: HELP[prefix],
    };
  }
  type Subset = ReturnType<typeof subsetOf>;
  const fit = $derived(subsetOf('order_fit'));
  const root = $derived(subsetOf('root'));
  function toggleSubset(s: Subset, v: unknown, on: boolean) {
    pseudotime.setSubsetValues(
      key,
      s.prefix,
      s.cats.map((c) => c.value).filter((x) => (same(x, v) ? on : s.kept.some((k) => same(k, x)))),
    );
  }
  // Order's block: Principal curve's run result (while Order holds the run's embedding and components), else the Order
  // preview's; Show curve and Color by order
  const block = $derived(pseudotime.orderBlock(key));
  const curveOff = $derived(pseudotime.curveOff(key));
  // Previews
  const orderWhy = $derived(pseudotime.previewOrderBlock(key));
  const orderTip = $derived(pseudotime.previewOrderTip(key));
  const orderBusy = $derived(pseudotime.pending === 'order');
  const orderStale = $derived(pseudotime.orderStale(key));
  const fitWhy = $derived(pseudotime.previewFitsBlock(key));
  const fitTip = $derived(fitWhy || panel?.actions?.preview_fits?.tooltip || '');
  const fitBusy = $derived(pseudotime.pending === 'fit');
  const fitPrev = $derived(pseudotime.fitPreview(key));
  const stale = $derived(why.order.startsWith('Embedding changed'));
  const guide = $derived(pseudotime.drawnGuide(key));
  const drawWhy = $derived(lockWhy || (pseudotime.drawing && !drawingHere ? 'Drawing a path' : '') || pseudotime.basisProblem(key));
  const axisLabel = (j: number) => (j === 0 ? 'Component X' : j === 1 ? 'Component Y' : `Component ${j + 1}`);

  // ---- Fit
  const useRep = $derived(typeof vals.use_rep === 'string' ? vals.use_rep : '');
  const fitOptions = $derived(((panel?.params.use_rep?.options ?? []) as [string, unknown][]).filter(([, v]) => typeof v === 'string').map(([, v]) => v as string));
  const fitNote = $derived(useRep && !/pca/i.test(useRep) ? `Fit on ${basisName(useRep)} · distances not preserved` : '');

  /** sclab's params under the panel's names */
  const field = (name: string, label?: string) => {
    const p = param(name);
    const ps = panel?.params[name];
    return p && ps ? { p, ps: label ? { ...ps, label } : ps } : null;
  };
  const SEG_LABELS: [string, string][] = [
    ['Draw', 'draw'],
    ['Auto', 'auto'],
  ];
  const AUTO_LABELS: [string, string][] = [
    ['Polar', 'polar'],
    ['Principal curve', 'principal'],
  ];
  const SHAPE_LABELS: [string, string][] = [
    ['Closed', 'closed'],
    ['Open', 'open'],
  ];
</script>

<div class="secs">
  {#each SECTIONS as [sec, title], hi (sec)}
    {@const open = !pseudotime.isCollapsed(key, sec)}
    {@const reason = why[sec as Section]}
    <section class="sec" class:rule={hi > 0} aria-label={title}>
      <div class="headwrap">
        <button type="button" class="head" data-sc="row" aria-expanded={open} onclick={() => pseudotime.toggleSection(key, sec)}>
          <Icon name="chevron-down" size={16} class={open ? 'chev' : 'chev shut'} />
          <span>{title}</span>
        </button>
        {#if !open || reason || (sec === 'cells' && (cellsKey || cellsSel))}
          {@const text = reason || pseudotime.status(key, sec)}
          <span role="status" class="status" class:warn={!!reason} title={text}>{text}</span>
        {/if}
      </div>

      {#if open}
        {#if sec === 'cells'}
          {@render seg('cells-src', 'Source', SRC_LABELS, cellsSel ? 'selection' : 'category', (m) => pseudotime.setSrc(key, 'cells', m as 'category' | 'selection'), '', locked, lockWhy)}
          {#if cellsSel}
            {@render snapBlock('cells', pseudotime.snapOf(key, 'cells'), why.cells, '', locked)}
          {:else}
          <div class="param">
            <label class="lbl" for="gp-cells-{key}">Cells from</label>
            <select
              id="gp-cells-{key}"
              class="field {locked ? 'locked' : 'normal'}"
              data-sc="field"
              value={columnIndex}
              disabled={locked}
              onchange={(e) => pseudotime.setCellsKey(key, columnOptions[Number(e.currentTarget.value)]?.[1] ?? null)}
            >
              {#if columnIndex < 0}<option value={-1} disabled></option>{/if}
              {#each columnOptions as [l], i (i)}<option value={i}>{l}</option>{/each}
            </select>
          </div>
          {#if cellsKey}
            <div class="param">
              <div class="lblrow">
                <span class="lbl" id="gp-cats-{key}">Categories</span>
                {@render bulk('Categories', checksOf(categories, kept, locked), (on) => pseudotime.setCellsAll(key, on))}
              </div>
              <div class="chips" role="group" aria-labelledby="gp-cats-{key}">
                {#each categories as c (c.label)}
                  {@const on = kept.some((k) => same(k, c.value))}
                  {@const n = counts?.[c.label] ?? counts?.[String(c.value)]}
                  <label data-sc="chip" class="chip {locked ? 'locked' : 'normal'}" class:on>
                    <input name="gp-cat-{key}-{c.value}" type="checkbox" checked={on} disabled={locked} onchange={(e) => toggleCat(c.value, e.currentTarget.checked)} />
                    {c.label}{n != null ? ` · ${fmtN(n)}` : ''}
                  </label>
                {/each}
              </div>
              {#if why.cells}{@render warnLine(why.cells)}{/if}
            </div>
          {/if}
          {/if}
        {:else if sec === 'order'}
          {@render seg('method', 'Method', SEG_LABELS, mode, (m) => pseudotime.setMode(key, m as 'draw' | 'auto'))}
          {#if hasAuto && mode === 'auto'}
            {@render seg('auto', 'Auto method', AUTO_LABELS, autoM, (m) => pseudotime.setAutoMethod(key, m as 'polar' | 'principal'))}
            {#if principal}
              {@render seg('shape', 'Shape', SHAPE_LABELS, openShape ? 'open' : 'closed', (m) => pseudotime.setShape(key, m as 'closed' | 'open'), startNote ? 'Start set to As drawn' : '')}
            {/if}
          {/if}
          <div class="param">
            <label class="lbl" for="gp-rep-{key}">Embedding</label>
            <select
              id="gp-rep-{key}"
              class="field {orderOff ? 'locked' : 'normal'}"
              data-sc="field"
              value={rep}
              disabled={orderOff}
              title={orderLock || undefined}
              onchange={(e) => pseudotime.setOrderRep(key, e.currentTarget.value)}
            >
              {#each repOptions as o (o.key)}<option value={o.key}>{o.label}</option>{/each}
            </select>
          </div>
          {#if staleRep(rep)}{@render warnLine(PCA_TEXT.older)}{/if}
          {#if principal}
            <!-- Principal curve: toggle chips for the first min(10, n) components (pressed = searched; Open: used) -->
            <div class="param">
              <span class="lbl" id="gp-comps-{key}">{openShape ? 'Components' : 'Search components'}</span>
              <div class="chips" role="group" aria-labelledby="gp-comps-{key}">
                {#each chips as c (c)}
                  {@const on = dims.includes(c)}
                  <button
                    type="button"
                    data-sc="chip"
                    class="chip tog {orderOff ? 'locked' : 'normal'}"
                    class:on
                    aria-pressed={on}
                    disabled={orderOff}
                    title={orderLock || undefined}
                    onclick={() => pseudotime.toggleSearchDim(key, c)}>{componentName(rep, c)}</button
                  >
                {/each}
              </div>
              <span class="muted sc-num">{dims.length}&nbsp;selected</span>
              <span class="muted">{openShape ? 'Used to fit the path' : 'Searched for the pair with a loop · then refined'}</span>
              {#if dimsWarn}{@render warnLine(dimsWarn)}{/if}
            </div>
          {:else}
            <div class="param">
              <span class="lbl" id="gp-comps-{key}">Components</span>
              <div class="comps" role="group" aria-labelledby="gp-comps-{key}">
                {#each dims as d, j (j)}
                  <span class="comp">
                    <select
                      name="gp-order-dim-{key}-{j}"
                      class="field {orderOff ? 'locked' : 'normal'}"
                      data-sc="field"
                      aria-label={axisLabel(j)}
                      value={d}
                      disabled={orderOff}
                      title={orderLock || undefined}
                      onchange={(e) => pseudotime.setOrderDim(key, j, Number(e.currentTarget.value))}
                    >
                      {#each comps as c (c)}<option value={c}>{componentName(rep, c)}</option>{/each}
                    </select>
                    {#if mode === 'auto' && j >= 2 && !orderOff}
                      <button type="button" class="icon-btn drop" data-sc="btn-icon" aria-label="Remove {componentName(rep, d)}" title="Remove" onclick={() => pseudotime.dropOrderDim(key, j)}>
                        <Icon name="x" size={14} />
                      </button>
                    {/if}
                  </span>
                {/each}
                {#if mode === 'auto' && !orderOff && dims.length < width}
                  <button type="button" class="link" data-sc="link" onclick={() => pseudotime.addOrderDim(key)}>+ component</button>
                {/if}
              </div>
              {#if dimsWarn}{@render warnLine(dimsWarn)}{/if}
            </div>
          {/if}
          {#if principal}
            {@render seg('fit-src', 'Fit subset', SRC_LABELS, fitSel ? 'selection' : 'category', (m) => pseudotime.setSrc(key, 'order_fit', m as 'category' | 'selection'))}
            {#if fitSel}
              {@render snapBlock('order_fit', pseudotime.snapOf(key, 'order_fit'), pseudotime.snapWhy(key, 'order_fit'), HELP.order_fit, orderOff)}
            {:else}
              {@render subset(fit)}
            {/if}
            {#if openShape}{@render subset(root)}{/if}
          {/if}
          {@const dist = field('residue_threshold')}
          {#if dist}
            <ParamField step={key} p={dist.p} ps={dist.ps} value={vals.residue_threshold} locked={locked || drawingHere} onchange={(v) => steps.setValue(key, 'residue_threshold', v)} />
          {/if}
          {#if mode === 'draw'}
            <div class="param">
              <div class="pathrow">
                {#if !drawingHere}
                  <button type="button" class="btn" data-sc="btn-secondary" disabled={!!drawWhy} title={drawWhy || undefined} onclick={() => pseudotime.start(key)}>
                    <Icon name={lockWhy ? 'lock' : 'pen'} size={16} />
                    {guide ? 'Redraw' : 'Draw path'}
                  </button>
                {/if}
                <span class="muted sc-num">{pseudotime.pathText(key)}</span>
              </div>
              {#if stale}{@render warnLine(why.order)}{/if}
            </div>
          {/if}
          {#if block}
            <!-- Principal curve, after a run: the loop (or path), informational; else the Order preview: the cells it
                 ordered. Show curve, Color by order (a preview exists) -->
            <div class="res" role="group" aria-label={block.run ? 'Order result' : 'Order preview'}>
              <div class="reshead">
                <div class="reslines">
                  <span class="resline">{block.line}</span>
                  {#if block.line2}<span class="muted">{block.line2}</span>{/if}
                </div>
                {#if block.stale}<span class="stale">Out of date</span>{/if}
              </div>
              {#if block.sub}<span class="muted">{block.sub}</span>{/if}
              {#if block.curve}
                <label class="curvesw" class:off={!!curveOff} title={curveOff || undefined}>
                  <input name="gp-order-curve-{key}" type="checkbox" checked={pseudotime.orderCurveOn && !curveOff} disabled={!!curveOff} onchange={() => pseudotime.toggleOrderCurve()} />
                  <span>Show curve</span>
                </label>
              {/if}
              {#if block.color}
                <label class="curvesw">
                  <input name="gp-color-order-{key}" type="checkbox" checked={pseudotime.colorOrder} onchange={() => pseudotime.toggleColorOrder()} />
                  <span>Color by order</span>
                </label>
              {/if}
            </div>
          {/if}
          <div class="param">
            <div class="pathrow">
              <button
                type="button"
                class="btn"
                data-sc="btn-secondary"
                disabled={!!orderWhy}
                title={orderTip || undefined}
                aria-busy={orderBusy}
                onclick={() => pseudotime.previewOrder(key)}
              >
                {#if orderBusy}<Icon name="loader-circle" size={16} spin />{/if}
                {orderBusy ? 'Previewing…' : orderStale ? 'Update preview' : 'Preview order'}
              </button>
              {#if principal}<span class="muted">about 3&nbsp;s</span>{/if}
            </div>
          </div>
        {:else}
          <div class="param">
            <label class="lbl" for="gp-fit-{key}">Fit on</label>
            <select
              id="gp-fit-{key}"
              class="field {locked ? 'locked' : 'normal'}"
              data-sc="field"
              value={useRep}
              disabled={locked}
              onchange={(e) => steps.setValue(key, 'use_rep', e.currentTarget.value)}
            >
              {#if !fitOptions.includes(useRep)}<option value={useRep} disabled>{useRep ? basisName(useRep) : ''}</option>{/if}
              {#each repList(fitOptions, pcN, pcSaved, basisName, staleRep) as o (o.key)}<option value={o.key}>{o.label}</option>{/each}
            </select>
            {#if fitNote}<span class="muted">{fitNote}</span>{/if}
          </div>
          {#if staleRep(useRep)}{@render warnLine(PCA_TEXT.older)}{/if}
          {#each [['roughness', ''], ['min_snr', ''], ['key_added', '']] as [name] (name)}
            {@const f = field(name)}
            {#if f}
              <ParamField step={key} p={f.p} ps={f.ps} value={vals[name]} {locked} onchange={(v) => steps.setValue(key, name, v)} />
            {/if}
          {/each}
          <div class="param">
            <div class="pathrow">
              <button type="button" class="btn" data-sc="btn-secondary" disabled={!!fitWhy} title={fitTip || undefined} aria-busy={fitBusy} onclick={() => pseudotime.previewFits(key)}>
                {#if fitBusy}<Icon name="loader-circle" size={16} spin />{/if}
                {fitBusy ? 'Previewing…' : fitPrev?.stale || (fitPrev && orderStale) ? 'Update preview' : 'Preview fits'}
              </button>
            </div>
            {#if fitPrev}
              <span class="muted sumrow sc-num">{fitPrev.summary}{#if fitPrev.stale}<span class="stale">Out of date</span>{/if}</span>
            {/if}
          </div>
          <StartControls {key} />
        {/if}
      {/if}
    </section>
  {/each}
</div>

{#snippet seg(id: string, label: string, opts: [string, string][], cur: string, pick: (m: string) => void, note = '', off = orderOff, tip = orderLock)}
  <div class="param">
    <span class="lbl" id="gp-{id}-{key}">{label}</span>
    <div class="seg" role="radiogroup" aria-labelledby="gp-{id}-{key}">
      {#each opts as [l, m] (m)}
        <button
          type="button"
          role="radio"
          data-sc="seg"
          class:on={cur === m}
          aria-checked={cur === m}
          disabled={off}
          title={tip || undefined}
          onclick={() => pick(m)}>{l}</button
        >
      {/each}
    </div>
    {#if note}<span class="muted">{note}</span>{/if}
  </div>
{/snippet}

<!-- Selection source: the snapshot card (count and summary, as code | as mask, ×), the mask note and "Selection
     changed · Update from selection"; without a snapshot "Use current selection · N cells" or "No selection · Open
     Select"; then the help line and the reason (with a snapshot) -->
{#snippet snapBlock(sub: GpSub, snap: GpSnap | null, why: string, help: string, off: boolean)}
  {@const busy = pseudotime.taking === sub}
  {@const useOff = off || !!pseudotime.taking || selection.pending}
  <div class="param">
    {#if snap}
      <div class="snapcard" role="group" aria-label="Selection snapshot">
        <div class="snapbody">
          <span class="snaptext">{snapText(snap)}</span>
          <span class="tag">as {snap.mode}</span>
        </div>
        <button type="button" class="icon-btn snapx" data-sc="btn-icon" aria-label="Clear snapshot" title="Clear snapshot" disabled={off} onclick={() => pseudotime.clearSnap(key, sub)}>
          <Icon name="x" size={14} />
        </button>
      </div>
      {#if snap.mode === 'mask'}<span class="muted">{MASK_NOTE}</span>{/if}
      {#if selNow && pseudotime.snapChanged(key, sub)}
        <span class="muted"
          >Selection changed · <button type="button" class="link" data-sc="link" disabled={useOff} onclick={() => pseudotime.useSelection(key, sub)}>Update from selection</button></span
        >
      {/if}
    {:else if selNow}
      <button
        type="button"
        class="btn snapuse"
        data-sc="btn-secondary"
        disabled={useOff}
        aria-busy={busy}
        title={(off ? lockWhy || orderLock : '') || undefined}
        onclick={() => pseudotime.useSelection(key, sub)}
      >
        {#if busy}<Icon name="loader-circle" size={16} spin />{/if}
        Use current selection · {fmtCount(selNow.count, 'cell')}
      </button>
    {:else}
      <span class="muted">No selection · <button type="button" class="link" data-sc="link" onclick={() => ui.openTab('select')}>Open Select</button></span>
    {/if}
    {#if help}<span class="muted">{help}</span>{/if}
    {#if snap && why}{@render warnLine(why)}{/if}
  </div>
{/snippet}

{#snippet subset(s: Subset)}
  <div class="param">
    <label class="lbl" for="gp-{s.prefix}-{key}">{s.keyLabel}</label>
    <select
      id="gp-{s.prefix}-{key}"
      class="field {orderOff ? 'locked' : 'normal'}"
      data-sc="field"
      value={s.index}
      disabled={orderOff}
      title={orderLock || undefined}
      onchange={(e) => pseudotime.setSubsetKey(key, s.prefix, s.options[Number(e.currentTarget.value)]?.[1] ?? null)}
    >
      {#if s.index < 0}<option value={-1} disabled></option>{/if}
      {#each s.options as [l], i (i)}<option value={i}>{l}</option>{/each}
    </select>
    {#if !s.shown}<span class="muted">{s.help}</span>{/if}
    {#if s.keyWarn}{@render warnLine(s.keyWarn)}{/if}
  </div>
  {#if s.shown}
    <div class="param">
      <div class="lblrow">
        <span class="lbl" id="gp-{s.prefix}-cats-{key}">{s.valsLabel}</span>
        {@render bulk(s.valsLabel, checksOf(s.cats, s.kept, orderOff), (on) => pseudotime.setSubsetAll(key, s.prefix, on, s.cats.map((c) => c.value)))}
      </div>
      <div class="chips" role="group" aria-labelledby="gp-{s.prefix}-cats-{key}">
        {#each s.cats as c (c.label)}
          {@const on = s.kept.some((k) => same(k, c.value))}
          {@const n = s.counts?.[c.label] ?? s.counts?.[String(c.value)]}
          <label data-sc="chip" class="chip {orderOff ? 'locked' : 'normal'}" class:on>
            <input name="gp-subset-{s.prefix}-{key}-{c.value}" type="checkbox" checked={on} disabled={orderOff} onchange={(e) => toggleSubset(s, c.value, e.currentTarget.checked)} />
            {c.label}{n != null ? ` · ${fmtN(n)}` : ''}
          </label>
        {/each}
      </div>
      <span class="muted">{s.help}</span>
      {#if s.valsWarn}{@render warnLine(s.valsWarn)}{/if}
    </div>
  {/if}
{/snippet}

{#snippet bulk(label: string, checks: { on: boolean; disabled: boolean }[], onset: (on: boolean) => void)}
  {#if checks.length >= CHECK_ALL_FROM}
    <span class="count sc-num">{CHECK_ALL_TEXT.count(checks.filter((c) => c.on).length, checks.length)}</span>
    <AllNone {label} {checks} {onset} />
  {/if}
{/snippet}

{#snippet warnLine(text: string)}
  <span role="status" class="warnline">
    <Icon name="triangle-alert" size={14} />
    <span>{text}</span>
  </span>
{/snippet}

<style>
  .secs {
    display: flex;
    flex-direction: column;
    gap: var(--sc-field-gap);
  }
  .sec {
    display: flex;
    flex-direction: column;
    gap: var(--sc-field-gap);
  }
  .sec.rule {
    padding-top: var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
  }
  .headwrap {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    box-sizing: border-box;
    width: calc(100% + 8px);
    height: var(--sc-h-sm);
    margin: 0 -4px;
    padding: 0 4px;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    cursor: pointer;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink);
    text-align: left;
  }
  .head:hover {
    background: var(--sc-surface-sunk);
  }
  .head :global(.chev) {
    flex: 0 0 auto;
    color: var(--sc-ink-2);
  }
  .head :global(.chev.shut) {
    transform: rotate(-90deg);
  }
  .status {
    display: block;
    padding-left: 20px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
  }
  .status.warn {
    color: var(--sc-warn-ink);
  }
  .param {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .lbl {
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .lblrow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .count {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    white-space: nowrap;
  }
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    font-size: var(--sc-fs-sm);
    color: var(--sc-link);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .link:disabled {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .field.locked {
    background: var(--sc-surface-2);
    border-color: var(--sc-line-soft);
    color: var(--sc-ink);
    cursor: not-allowed;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-2);
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    height: var(--sc-h-sm);
    padding: 0 var(--sc-s-2);
    border-radius: var(--sc-r-sm);
    border: 1px solid var(--sc-line-strong);
    background: var(--sc-surface);
    color: var(--sc-ink);
    font-weight: var(--sc-fw-medium);
    line-height: var(--sc-lh-tight);
    cursor: pointer;
    white-space: nowrap;
  }
  .chip input {
    margin: 0;
    width: 14px;
    height: 14px;
    accent-color: var(--sc-ink);
  }
  .chip.normal.on {
    background: var(--sc-ink);
    border-color: var(--sc-ink);
    color: var(--sc-on-accent);
    font-weight: var(--sc-fw-semibold);
  }
  .chip.normal.on input {
    accent-color: var(--sc-on-accent);
  }
  .chip.locked {
    background: var(--sc-surface-2);
    border-color: var(--sc-line-soft);
    cursor: not-allowed;
  }
  .chip.locked.on {
    font-weight: var(--sc-fw-semibold);
  }
  .seg {
    display: grid;
    grid-template-columns: repeat(2, minmax(64px, auto));
    justify-self: start;
    width: max-content;
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    box-sizing: border-box;
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-3);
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
  .chip.tog {
    justify-content: center;
    min-width: 44px;
    font-family: inherit;
    font-size: inherit;
  }
  .chip.tog:disabled {
    cursor: not-allowed;
  }
  .res {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    box-sizing: border-box;
    padding: var(--sc-s-2) var(--sc-s-3);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
    background: var(--sc-insp-data-bg, transparent);
  }
  .reshead {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--sc-s-2);
  }
  .reslines {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .stale {
    display: inline-flex;
    align-items: center;
    flex: 0 0 auto;
    box-sizing: border-box;
    height: 20px;
    padding: 0 6px;
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-sm);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-muted);
    white-space: nowrap;
  }
  .sumrow {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sc-s-2);
  }
  .resline {
    font-size: var(--sc-fs-md);
    line-height: var(--sc-lh-snug);
    color: var(--sc-ink);
  }
  .curvesw {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-row);
    color: var(--sc-ink);
    cursor: pointer;
  }
  .curvesw input {
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--sc-ink);
  }
  .curvesw.off {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .comps {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .comp {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .comp select {
    width: 96px;
  }
  .drop {
    width: 20px;
    height: 20px;
  }
  .pathrow {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sc-s-2) var(--sc-s-3);
  }
  .muted {
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-muted);
  }
  /* the selection snapshot card (StepPanel.dc.html snapCardStyle; the tag as the selection chip's) */
  .snapcard {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    box-sizing: border-box;
    padding: var(--sc-s-2) var(--sc-s-1) var(--sc-s-2) var(--sc-s-3);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
    background: var(--sc-insp-data-bg, transparent);
  }
  .snapbody {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sc-s-1);
    flex: 1 1 auto;
    min-width: 0;
  }
  .snaptext {
    font-size: var(--sc-fs-md);
    line-height: var(--sc-lh-snug);
    color: var(--sc-ink);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .tag {
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    box-sizing: border-box;
    height: 20px;
    padding: 0 6px;
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface-sunk);
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    line-height: 20px;
  }
  .snapx {
    flex: 0 0 auto;
    width: 24px;
    height: 24px;
  }
  .snapuse {
    align-self: flex-start;
  }
  .warnline {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-warn-ink);
  }
  .warnline :global(svg) {
    flex: 0 0 auto;
    margin-top: 1px;
    color: var(--sc-warn);
  }
</style>
