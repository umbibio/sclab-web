<!-- The Select tab (LayoutB.dc.html tabSelect, sxVals; HANDOFF "Selection UI"): the selection = drawn parts AND filters.
     Headline "2,340 cells selected · 19.8% of 11,834" ("0 cells selected · draw a lasso or add a filter"); while a job
     runs "Locked while Keep selected runs" and nothing can change; the shape row: every drawn part in drawing order with
     its operator ("Lasso on UMAP", "2 shapes on UMAP", "Lasso on UMAP − box on PCA ∩ range on total_counts"),
     × Remove shape; "Shapes need a 2D plot" while the plot is 3D); a 1D range alone as a read-only card; the filter cards and
     "All filters must match" at 2+; + Add filter (searchable list of every obs column); the provenance line
     ("Reproducible as code" | "Recorded as a cell mask · union of selections") with its tag; Keep selected, Drop selected
     (confirm dialog, then a job), Label… (inline panel); "Load into memory first" in view only; Invert · Clear
     selection (Invert folds the parts and filters into one "Not (…)" row). -->
<script lang="ts">
  import { keyHint } from '../../util/shortcuts';
  import { keyPrefs } from '../../state/shortcuts.svelte';
  import { maskReason, shapeWord } from '../../plot/select';
  import { fmtInt } from '../../state/clock.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { dimsOf, plots } from '../../state/plots.svelte';
  import { selectRun } from '../../state/selectRun.svelte';
  import { selection } from '../../state/selection.svelte';
  import { steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import Icon from '../Icon.svelte';
  import AddFilter from './AddFilter.svelte';
  import FilterCardView from './FilterCardView.svelte';
  import LabelPanel from './LabelPanel.svelte';
  import { viewerMode } from '../../viewer/mode';
  import { labelEscape } from '../../util/keys';

  /** the published viewer: selection only (no Keep, Drop or Label: they write History) */
  const viewer = viewerMode.on;

  const m = $derived(selection.live);
  const sel = $derived(selection.current);
  const n = $derived(sel?.count ?? 0);
  const total = $derived(sel?.total ?? m?.total ?? 0);
  const any = $derived(!!sel);
  const pct = $derived(!sel ? '' : n >= sel.total ? '100' : n === 0 ? '0' : ((n / sel.total) * 100).toFixed(1));
  // the step queue: Keep / Drop and Label wait for it ("Wait for the queue")
  const locked = $derived(steps.busy || steps.queueHold > 0);
  const lockLine = $derived(selectRun.lockLine);
  const invertOff = $derived(selectRun.invertReason());
  const shapes = $derived(m?.shapes ?? []);
  const controls = $derived(plots.shownControls);
  const is3 = $derived(!!controls && dimsOf(controls) === '3D');
  /** a 1D range alone: the read-only card */
  const range = $derived(shapes.length === 1 && shapes[0].shape.type === 'range' ? shapes[0] : null);
  /** the full list of parts, "Lasso on UMAP" (a shape word first is capitalized) */
  const shapeText = $derived.by(() => {
    if (!shapes.length) return 'Shapes need a 2D plot';
    const t = shapeWord(shapes);
    return /^(lasso|box|range) /.test(t) ? t[0].toUpperCase() + t.slice(1) : t;
  });
  const cards = $derived(m?.cards ?? []);
  const many = $derived(cards.filter((c) => !selection.gone(c.column)).length + (range ? 1 : 0) >= 2);
  const why = $derived(sel ? maskReason(sel) : '');
  const all = $derived(!!sel && n >= sel.total);
  const viewOnly = $derived(ui.viewOnly || !!dataset.lazy);

  let addOpen = $state(false);

  const tip = (kind: 'keep' | 'drop' | 'label') => (locked ? '' : selectRun.reason(kind));

  // Escape closes the Label panel first (capture: before the plot's Escape clears the selection), but not while a
  // shape is being dragged: that Escape drops the drag (the plot's handler); the next one closes the panel
  function winKey(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    const dialog = !!document.querySelector('[role="dialog"]');
    if (!labelEscape(e, { labelOpen: !!selectRun.label, dragging: selection.dragging, catOpen: ui.catOpen, dialog })) return;
    e.preventDefault();
    e.stopPropagation();
    selectRun.toggleLabel();
  }
</script>

<svelte:window onkeydowncapture={winKey} />

<div class="sx">
  <div class="headline" role="status" aria-live="polite">
    <strong>{fmtInt(n)}</strong>
    <span class="hl">cells selected</span>
    <span class="sub">{any ? `· ${pct}% of ${fmtInt(total)}` : '· draw a lasso or add a filter'}</span>
  </div>
  {#if locked}
    <div class="lock"><Icon name="lock" size={16} style="color:var(--sc-muted)" /><span>{lockLine}</span></div>
  {/if}
  <fieldset class="edit" disabled={locked}>
    {#if (shapes.length && !range) || (is3 && !shapes.length)}
      <div class="shape">
        <Icon name="lasso" size={16} style="color:var(--sc-muted)" />
        <span class="stext" title={shapeText}>{shapeText}</span>
        {#if shapes.length && !range}
          <button type="button" data-sc="btn-icon" class="x" aria-label="Remove shape" title="Remove shape" onclick={() => selection.removeShapes()}>
            <Icon name="x" size={14} />
          </button>
        {/if}
      </div>
    {/if}
    <div class="cards">
      {#if range && range.shape.type === 'range'}
        <div class="rcard" role="group" aria-label={range.on}>
          <span class="rchev" aria-hidden="true"><Icon name="chevron-right" size={14} /></span>
          <Icon name="hash" size={14} style="color:var(--sc-muted)" />
          <span class="rname">{range.on}</span>
          <span class="rsum">{range.shape.text}</span>
          <button type="button" data-sc="btn-icon" class="x" aria-label="Remove filter {range.on}" title="Remove filter" onclick={() => selection.removeShapes()}>
            <Icon name="x" size={14} />
          </button>
        </div>
      {/if}
      {#each cards as card (card.column)}
        <FilterCardView {card} disabled={locked} />
      {/each}
      {#if many}<span class="muted">All filters must match</span>{/if}
      <div class="add">
        <button type="button" class="btn addbtn" data-sc="btn-secondary" aria-expanded={addOpen} onclick={() => (addOpen = !addOpen)}>
          <Icon name="plus" size={16} />
          Add filter
        </button>
        {#if addOpen && !locked}<AddFilter onclose={() => (addOpen = false)} />{/if}
      </div>
    </div>
    <div class="foot">
      {#if any}
        <div class="prov">
          <span class="ptext">{why ? `Recorded as a cell mask · ${why}` : 'Reproducible as code'}</span>
          <span class="tag">{why ? 'as mask' : 'as code'}</span>
        </div>
      {/if}
      {#if !viewer}
      <div class="acts">
        <button type="button" class="btn" data-sc="btn-secondary" disabled={!selectRun.can('keep')} title={tip('keep')} onclick={() => void selectRun.openAsk('keep')}>Keep selected</button>
        <button type="button" class="btn" data-sc="btn-secondary" data-tip="keep-drop" disabled={!selectRun.can('drop')} title={tip('drop')} onclick={() => void selectRun.openAsk('drop')}>Drop selected</button>
        <button
          type="button"
          class="btn"
          data-sc="btn-secondary"
          disabled={!selectRun.can('label') && !selectRun.label}
          title={tip('label')}
          aria-expanded={!!selectRun.label}
          onclick={() => selectRun.toggleLabel()}>Label…</button
        >
      </div>
      {/if}
      {#if viewOnly && !viewer}
        <span class="muted">Load into memory first</span>
      {:else if all}
        <span class="muted">All cells selected</span>
      {/if}
      {#if selectRun.label && !viewer}<LabelPanel disabled={locked} />{/if}
      <div class="links">
        <button type="button" data-sc="link" class="clear" disabled={!!invertOff} title={invertOff || keyHint('Invert selection', 'invert', keyPrefs.single)} onclick={() => selectRun.invert()}>Invert</button>
        {#if m}
          <span class="muted" aria-hidden="true">·</span>
          <button type="button" data-sc="link" class="clear" onclick={() => selection.clear()}>Clear selection</button>
        {/if}
      </div>
    </div>
  </fieldset>
</div>

<style>
  .sx {
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    font-size: var(--sc-fs-md);
  }
  .headline {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0 var(--sc-s-2);
  }
  .headline strong {
    font-size: var(--sc-fs-2xl);
    font-weight: var(--sc-fw-semibold);
    letter-spacing: var(--sc-tracking-tight);
    line-height: var(--sc-lh-tight);
    font-variant-numeric: tabular-nums;
  }
  .hl {
    font-weight: var(--sc-fw-medium);
  }
  .sub {
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
  }
  .lock {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    background: var(--sc-surface-sunk);
    border-radius: var(--sc-r-md);
    color: var(--sc-ink);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
  }
  .edit {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  .shape {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-md);
    padding-left: var(--sc-s-3);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    background: var(--sc-insp-data-bg, transparent);
  }
  .stext {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .x {
    flex: 0 0 auto;
    box-sizing: border-box;
    width: 28px;
    height: 28px;
    margin-right: 1px;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink-2);
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .cards {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .rcard {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-md);
    padding-left: var(--sc-s-2);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-lg);
    background: var(--sc-insp-data-bg, transparent);
  }
  .rchev {
    display: inline-flex;
    visibility: hidden;
  }
  .rname {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
  }
  .rsum {
    flex: 0 1 auto;
    min-width: 0;
    margin-left: auto;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
  }
  .muted {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .add {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .addbtn {
    align-self: flex-start;
  }
  .foot {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding-top: var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
  }
  .prov {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
    color: var(--sc-muted);
  }
  .ptext {
    flex: 1 1 auto;
    min-width: 0;
  }
  .tag {
    flex: 0 0 auto;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    line-height: 20px;
    padding: 0 6px;
    border-radius: var(--sc-r-sm);
    background: var(--sc-surface-sunk);
    color: var(--sc-ink-2);
  }
  .acts {
    display: flex;
    gap: var(--sc-s-2);
    flex-wrap: wrap;
  }
  .links {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-2);
  }
  .clear {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .clear:disabled {
    color: var(--sc-faint);
    cursor: default;
  }
</style>
