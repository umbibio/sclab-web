<!-- The Columns panel of Cells and Genes (Secondary.dc.html colPanelVals, HANDOFF "Column editor"): a 360 px side panel
     right of the table. List: every column with its dtype tag, the step that wrote it, Edit categories (categorical
     only) and Show or hide; select, then Drop (a confirm follows) or + Add column. Add column: name, type, initial
     value, the category editor for a categorical. Edit categories: rename inline, reorder (drag or arrows), remove (the
     cells become empty), add, Ordered. Locked while a job runs and in view only; the batch key can't be dropped or
     edited; a step sclab lacks is disabled. A number column has Make categorical (a tag icon; whole numbers with 50 or fewer
     distinct values also carry the tag "looks like categories"). Cells also list the embeddings (obsm) under the
     columns, selected and dropped with the same Drop button. State: state/columns.svelte.ts. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { GS_TEXT } from '../../geneSetSteps';
  import { scoreColumns } from '../../state/geneSetSteps.svelte';
  import { gapSlot, slotAt, slotTarget } from '../../util/reorder';
  import { fmtCount } from '../../nb';
  import type { ColDtype } from '../../backend';
  import { BATCH_TIP, DT_OPTS, dtTag, EMB_TEXT, LOOKS_TAG, MAKE_LABEL, NEED_SCLAB } from '../../state/columns';
  import { columns } from '../../state/columns.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { GENES_TEXT } from '../../timeGenes';
  import { fmtInt } from '../../state/clock.svelte';
  import { steps } from '../../state/steps.svelte';
  import { tables, type Frame } from '../../state/tables.svelte';
  import Icon from '../Icon.svelte';

  let { frame }: { frame: Frame } = $props();

  const p = $derived(columns.panel(frame));
  /** Gene Set Scores' columns: named by their label ("% Mitochondrial", the column in the tooltip), the muted "gene set" tag on the second line */
  const gsCols = $derived<Record<string, string>>(frame === 'obs' ? Object.fromEntries(scoreColumns().map((g) => [g.col, g.label])) : {});
  /** Genes: the true/false columns a step can take as a gene subset, with the muted "gene tag" */
  const tagCols = $derived(new Set(frame === 'var' ? (dataset.summary?.gene_tags ?? []).map((t) => t.column) : []));
  const lock = $derived(columns.lock);
  const list = $derived(columns.list(frame));
  const rows = $derived(columns.rows(frame));
  const nSel = $derived(p.sel.length);
  const dropOff = $derived(columns.off(frame, 'drop_columns'));
  /** Cells' Embeddings section; none where sclab can't drop them */
  const embedded = $derived(frame === 'obs' && !!list?.support.drop_embeddings);
  const embRows = $derived(embedded ? columns.embeddingRows() : []);
  const nEmb = $derived(embRows.filter((r) => r.selected).length);
  const embOff = $derived(columns.off(frame, 'drop_embeddings'));
  /** why the one Drop button is off for what is selected ('' = on) */
  const pressOff = $derived((nSel ? dropOff : '') || (nEmb ? embOff : '') || (!nSel && !nEmb ? dropOff : ''));
  const picked = $derived(nSel + nEmb);
  const addOff = $derived(columns.off(frame, 'add_column'));
  const setOff = $derived(columns.off(frame, 'set_categories'));
  const noSclab = $derived(!!list && !list.support.drop_columns && !list.support.add_column && !list.support.set_categories);
  const makeOff = $derived(columns.makeOff(frame));
  const nHidden = $derived(rows.filter((r) => !r.shown).length);

  // the panel follows the dataset: a list again after a step, an open or a restore
  $effect(() => {
    void tables.dataId();
    void steps.busy;
    if (p.open) void columns.ensure(frame);
  });

  let catListEl: HTMLElement | undefined = $state();
  /** Add category: the new row's input takes focus. */
  async function addCategory() {
    columns.addRow(frame);
    await tick();
    const inputs = catListEl?.querySelectorAll<HTMLInputElement>('input.catname');
    inputs?.[inputs.length - 1]?.focus();
  }

  const add = $derived(p.add);
  const addCheck = $derived(columns.checkAdd(frame));
  const edit = $derived(p.edit);
  const editCheck = $derived(columns.checkEdit(frame));
  const catRows = $derived(columns.catRows(frame));
  const isCat = $derived(p.mode === 'edit' || (p.mode === 'add' && add?.dt === 'category'));
  const catErrs = $derived(p.mode === 'edit' ? (editCheck?.errs ?? []) : (addCheck?.catErrs ?? []));
  const counts = $derived(p.mode === 'edit' ? (editCheck?.counts ?? []) : columns.addCounts(frame));
  const shownRows = $derived(p.mode === 'edit' ? (editCheck?.rows ?? []) : (catRows ?? []));
  const ordered = $derived(p.mode === 'edit' ? !!edit?.ordered : !!add?.ordered);
  const unit = (n: number) => `${fmtInt(n)}\u00a0${frame === 'obs' ? (n === 1 ? 'cell' : 'cells') : n === 1 ? 'gene' : 'genes'}`;

  const title = $derived(p.mode === 'add' ? 'Add column' : p.mode === 'edit' ? (edit?.column ?? '') : 'Columns');
  const tag = $derived(p.mode === 'edit' && edit ? dtTag('category', edit.ordered) : '');
  const warn = $derived(p.mode === 'edit' ? columns.editWarning(frame) : '');
  const plotNote = $derived(p.mode === 'edit' ? columns.editColorsPlot(frame) : '');
  const goneNote = $derived(p.mode === 'edit' ? (editCheck?.gone ?? '') : '');
  const okOff = $derived(p.mode === 'add' ? !!lock || addOff !== '' : !!lock || setOff !== '' || !editCheck || !editCheck.changed || editCheck.errs.some(Boolean) || columns.working);
  // Add stays clickable while the form is incomplete: a press shows the missing name
  const okReady = $derived(!okOff && (p.mode !== 'add' || !!addCheck?.ok));
  const okTip = $derived((p.mode === 'add' ? addOff : setOff) || lock);

  // Drag to reorder: the row held (dimmed once the browser has taken its drag image) and the slot it would land in
  // (0..count, util/reorder); the list opens a gap there, none at a no-op slot. The drop uses the slot shown.
  let dragFrom: number | null = null;
  let dimFrom = $state<number | null>(null);
  let dragSlot = $state(-1);
  const gap = $derived(gapSlot(dimFrom, dragSlot));
  function dragClear() {
    dragFrom = dimFrom = null;
    dragSlot = -1;
  }

  function onOk() {
    if (p.mode === 'add') void columns.applyAdd(frame);
    else void columns.applyEdit(frame);
  }
  const swatch = (i: number) => `background:var(--sc-cat-${(i % 20) + 1})`;
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && dragFrom !== null && dragClear()} />

{#if p.open}
  <aside id="sc-cols-panel" class="panel" aria-label={title}>
    <div class="head">
      {#if p.mode !== 'list'}
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Back to columns" title="Back to columns" onclick={() => columns.back(frame)}>
          <Icon name="arrow-left" size={16} />
        </button>
      {/if}
      <h3 class="title" class:mono={p.mode === 'edit'}>{title}</h3>
      {#if tag}<span class="tag">{tag}</span>{/if}
      <span class="grow" aria-hidden="true"></span>
      <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close columns" title="Close" onclick={() => columns.close(frame)}>
        <Icon name="x" size={16} />
      </button>
    </div>

    <div class="body">
      {#if lock || noSclab}
        <div class="lock" title={lock || NEED_SCLAB}>
          <Icon name="lock" size={16} style="flex:0 0 auto;color:var(--sc-muted)" /><span>{lock || NEED_SCLAB}</span>
        </div>
      {/if}

      {#if p.mode === 'list'}
        <div class="tools">
          <button type="button" class="btn" data-sc={addOff ? '' : 'btn-secondary'} class:sec={!addOff} disabled={!!addOff} title={addOff || undefined} onclick={() => columns.startAdd(frame)}>
            <Icon name="plus" size={14} />Add column
          </button>
          <button
            type="button"
            class="btn"
            data-sc={pressOff || !picked ? '' : 'btn-danger'}
            class:danger={!pressOff && !!picked}
            disabled={!!pressOff || !picked}
            data-drop
            title={pressOff || (picked ? undefined : 'Select columns first')}
            onclick={() => void columns.askDrop(frame)}>{EMB_TEXT.button(nSel, nEmb)}</button
          >
        </div>
        <div role="list" aria-label="Columns" class="list">
          {#each rows as c, i (c.name)}
            {@const batchTip = c.batch ? BATCH_TIP : ''}
            {@const selOff = !!dropOff || c.batch}
            <div role="listitem" data-sc="row" class="item" class:first={i === 0} class:sel={c.selected}>
              <input
                name="col-select-{c.name}"
                type="checkbox"
                class="cb"
                checked={c.selected}
                disabled={selOff}
                aria-label="Select {c.name}"
                title={batchTip || dropOff || undefined}
                onchange={(e) => columns.select(frame, c.name, e.currentTarget.checked)}
              />
              <div class="what">
                <div class="line">
                  <span class="name" class:dim={!c.shown} title={c.name}>{gsCols[c.name] ?? c.name}</span>
                  <span class="tag">{dtTag(c.dtype, c.ordered)}</span>
                  {#if c.looks}<span class="tag soft" data-looks-categorical>{LOOKS_TAG}</span>{/if}
                </div>
                {#if gsCols[c.name]}
                  <!-- the gene set tag on the second line: the label keeps the first line's width -->
                  <span class="subrow">
                    <span class="tag" data-gene-set>{GS_TEXT.tag}</span>
                    {#if c.by || c.batch}<span class="sub">{[c.by ? `Written by ${c.by}` : '', c.batch ? 'Batch key' : ''].filter(Boolean).join(' · ')}</span>{/if}
                  </span>
                {:else if tagCols.has(c.name)}
                  <span class="subrow">
                    <span class="tag" data-gene-tag>{GENES_TEXT.tag}</span>
                    {#if c.by}<span class="sub">Written by {c.by}</span>{/if}
                  </span>
                {:else if c.by || c.batch}
                  <span class="sub">{[c.by ? `Written by ${c.by}` : '', c.batch ? 'Batch key' : ''].filter(Boolean).join(' · ')}</span>
                {/if}
              </div>
              {#if c.dtype === 'category'}
                <button
                  type="button"
                  data-sc="btn-icon"
                  class="ib"
                  disabled={!!setOff || c.batch}
                  aria-label="Edit categories of {c.name}"
                  title={batchTip || setOff || 'Edit categories'}
                  onclick={() => void columns.startEdit(frame, c.name)}><Icon name="pen" size={14} /></button
                >
              {/if}
              {#if c.distinct !== null}
                <button
                  type="button"
                  data-sc="btn-icon"
                  class="ib"
                  data-make-categorical
                  disabled={!!makeOff || c.batch}
                  aria-label="{MAKE_LABEL}: {c.name}"
                  title={makeOff || batchTip || MAKE_LABEL}
                  onclick={() => void columns.startMake(frame, c.name)}><Icon name="tag" size={14} /></button
                >
              {/if}
              <button
                type="button"
                data-sc="btn-icon"
                class="ib"
                class:faint={!c.shown}
                disabled={c.lastShown}
                aria-pressed={c.shown}
                aria-label="{c.shown ? 'Hide' : 'Show'} {c.name}"
                title={c.lastShown ? 'Last shown column' : c.shown ? 'Hide in the table' : 'Show in the table'}
                onclick={() => columns.setShown(frame, c.name, !c.shown)}><Icon name={c.shown ? 'eye' : 'eye-off'} size={14} /></button
              >
            </div>
          {/each}
        </div>
        {#if embedded}
          <h4 class="label section" id="sc-cols-embeddings">{EMB_TEXT.section}</h4>
          {#if embRows.length}
            <div role="list" aria-labelledby="sc-cols-embeddings" class="list">
              {#each embRows as e, i (e.key)}
                <div role="listitem" data-sc="row" class="item" class:first={i === 0} class:sel={e.selected} data-embedding={e.key}>
                  <input
                    name="emb-select-{e.key}"
                    type="checkbox"
                    class="cb"
                    checked={e.selected}
                    disabled={!!embOff}
                    aria-label="Select {e.name}"
                    title={embOff || undefined}
                    onchange={(ev) => columns.selectEmbedding(e.key, ev.currentTarget.checked)}
                  />
                  <div class="what">
                    <div class="line"><span class="name" title={e.name}>{e.name}</span></div>
                    <span class="sub mono">{e.key} · {e.dims}D</span>
                    {#if e.by}<span class="sub">{EMB_TEXT.writtenBy(e.by)}</span>{/if}
                  </div>
                </div>
              {/each}
            </div>
          {:else}
            <span class="muted">{EMB_TEXT.none}</span>
          {/if}
        {/if}
        {#if list}
          <span class="muted sc-num">{fmtCount(rows.length, 'column')}{embRows.length ? ` · ${fmtCount(embRows.length, 'embedding')}` : ''}{nSel ? ` · ${nSel}\u00a0selected` : ''}{nHidden ? ` · ${nHidden}\u00a0hidden` : ''}</span>
        {/if}
      {/if}

      {#if p.mode === 'add' && add && addCheck}
        <label class="fieldwrap">
          <span class="label">Name</span>
          <input
            name="col-new-name"
            data-sc="field"
            class="field mono"
            value={add.name}
            oninput={(e) => columns.patchAdd(frame, { name: e.currentTarget.value, touched: true })}
            disabled={!!lock}
            aria-invalid={!!addCheck.nameErr}
            autocomplete="off"
            spellcheck="false"
          />
          {#if addCheck.nameErr}<span role="alert" class="err">{addCheck.nameErr}</span>{/if}
        </label>
        <label class="fieldwrap">
          <span class="label">Type</span>
          <select name="col-new-type" data-sc="field" class="field" value={add.dt} disabled={!!lock} onchange={(e) => columns.setType(frame, e.currentTarget.value as ColDtype)}>
            {#each DT_OPTS as [v, label] (v)}<option value={v}>{label}</option>{/each}
          </select>
        </label>
        <label class="fieldwrap">
          <span class="label">Initial value</span>
          {#if addCheck.initOpts}
            <select name="col-new-init-mode" data-sc="field" class="field" value={add.init} disabled={!!lock} onchange={(e) => columns.patchAdd(frame, { init: e.currentTarget.value })}>
              {#each addCheck.initOpts as o (o.v)}<option value={o.v}>{o.label}</option>{/each}
            </select>
          {:else}
            <input
              name="col-new-init"
              data-sc="field"
              class="field"
              class:num={add.dt === 'int' || add.dt === 'float'}
              value={add.init}
              oninput={(e) => columns.patchAdd(frame, { init: e.currentTarget.value })}
              disabled={!!lock}
              placeholder="Empty"
              aria-invalid={!!addCheck.initErr}
              autocomplete="off"
            />
          {/if}
          {#if addCheck.initErr}<span role="alert" class="err">{addCheck.initErr}</span>{/if}
        </label>
      {/if}

      {#if p.mode === 'edit'}
        {#if warn}
          <div role="note" class="warn">
            <Icon name="triangle-alert" size={16} style="flex:0 0 auto;margin-top:1px;color:var(--sc-warn)" /><span>{warn}</span>
          </div>
        {/if}
        {#if plotNote}<span class="muted">{plotNote}</span>{/if}
      {/if}

      {#if isCat && (p.mode === 'add' || (edit && edit.prev))}
        <div class="cats">
          <div class="catshead"><span class="label">Categories</span><span class="muted sc-num">{shownRows.length}</span></div>
          <div
            role="list"
            aria-label="Categories"
            class="catlist"
            bind:this={catListEl}
            ondragover={(e) => dragFrom !== null && e.preventDefault()}
            ondragleave={(e) => {
              if (!catListEl?.contains(e.relatedTarget as Node | null)) dragSlot = -1;
            }}
            ondrop={(e) => {
              e.preventDefault();
              const f = dragFrom;
              const to = f === null ? -1 : slotTarget(f, dragSlot);
              dragClear();
              if (f !== null && to >= 0) columns.moveCat(frame, f, to);
            }}
          >
            {#each shownRows as k, i (k.id)}
              {@const err = catErrs[i] ?? ''}
              <div
                role="listitem"
                class="cat"
                class:first={i === 0}
                draggable={!lock}
                class:dragging={dimFrom === i}
                class:gap-before={gap === i}
                class:gap-after={gap === shownRows.length && i === shownRows.length - 1}
                ondragstart={(e) => {
                  dragFrom = i;
                  e.dataTransfer?.setData('text/plain', String(i));
                  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
                  setTimeout(() => {
                    if (dragFrom === i) dimFrom = i;
                  }, 0);
                }}
                ondragover={(e) => {
                  if (dragFrom === null) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  dragSlot = slotAt(i, e.clientY, { start: r.top, size: r.height });
                }}
                ondragend={dragClear}
              >
                <div class="catline">
                  <span class="grip" aria-hidden="true" title="Drag to reorder"><Icon name="grip-vertical" size={14} /></span>
                  <span class="swatch" aria-hidden="true" style={swatch(i)}></span>
                  <input
                    name="col-category-{i}"
                    data-sc="field"
                    class="field mono catname"
                    value={k.name}
                    oninput={(e) => columns.renameRow(frame, i, e.currentTarget.value)}
                    disabled={!!lock}
                    aria-label="Category {i + 1} name"
                    aria-invalid={!!err}
                    autocomplete="off"
                    spellcheck="false"
                  />
                  <span class="count">{unit(counts[i] ?? 0)}</span>
                  <button type="button" data-sc="btn-icon" class="ib" disabled={!!lock || i === 0} aria-label="Move {k.name || 'category'} up" title="Move up" onclick={() => columns.moveCat(frame, i, i - 1)}>
                    <Icon name="arrow-up" size={14} />
                  </button>
                  <button type="button" data-sc="btn-icon" class="ib" disabled={!!lock || i === shownRows.length - 1} aria-label="Move {k.name || 'category'} down" title="Move down" onclick={() => columns.moveCat(frame, i, i + 1)}>
                    <Icon name="arrow-down" size={14} />
                  </button>
                  <button type="button" data-sc="btn-icon" class="ib" disabled={!!lock} aria-label="Remove {k.name || 'category'}" title="Remove" onclick={() => columns.removeRow(frame, i)}>
                    <Icon name="x" size={14} />
                  </button>
                </div>
                {#if err}<span role="alert" class="err pad">{err}</span>{/if}
              </div>
            {/each}
            {#if !shownRows.length}<span class="muted padbox">No categories</span>{/if}
          </div>
          {#if goneNote}<span role="status" class="gone">{goneNote}</span>{/if}
          <div>
            <button type="button" class="btn ghost" data-sc="btn-ghost" disabled={!!lock} onclick={addCategory}><Icon name="plus" size={14} />Add category</button>
          </div>
        </div>
        <div class="ordered">
          <label class="ord"><input name="col-ordered" type="checkbox" class="cb" checked={ordered} disabled={!!lock} onchange={(e) => columns.setOrdered(frame, e.currentTarget.checked)} /><span>Ordered</span></label>
          <span class="muted">Order is used for sorting and plots</span>
        </div>
      {/if}

      {#if p.mode === 'add'}<span class="muted">Fill values with Select → Label</span>{/if}
    </div>

    {#if p.mode !== 'list'}
      <div class="foot">
        <button type="button" class="btn sec" data-sc="btn-secondary" onclick={() => columns.back(frame)}>Cancel</button>
        <button type="button" class="btn" data-sc={okReady ? 'btn-primary' : ''} class:primary={okReady} disabled={okOff} title={okTip || undefined} onclick={onOk}
          >{p.mode === 'add' ? 'Add' : 'Apply'}</button
        >
      </div>
    {/if}
  </aside>
{/if}

<style>
  .panel {
    flex: 0 0 360px;
    width: 360px;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    border-left: 1px solid var(--sc-line);
  }
  .head {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: 48px;
    padding: var(--sc-s-2) var(--sc-s-2) var(--sc-s-2) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .title {
    margin: 0;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .title.mono {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-md);
  }
  .grow {
    flex: 1 1 auto;
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding: var(--sc-s-3) var(--sc-s-4);
  }
  .foot {
    flex: 0 0 auto;
    display: flex;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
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
  .tools {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    flex-wrap: wrap;
  }
  .btn.sec {
    background: var(--sc-surface);
    border-color: var(--sc-line-strong);
  }
  .btn.primary {
    background: var(--sc-primary, var(--sc-ink));
    color: var(--sc-on-primary, var(--sc-on-accent));
  }
  .btn.danger {
    background: var(--sc-danger);
    color: var(--sc-on-accent);
  }
  .btn.ghost {
    height: var(--sc-h-sm);
    padding: 0 var(--sc-s-2);
  }
  .list {
    display: flex;
    flex-direction: column;
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
  }
  .section {
    margin: var(--sc-s-2) 0 0;
  }
  .sub.mono {
    font-family: var(--sc-font-mono);
  }
  .item {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: 40px;
    padding: var(--sc-s-1) var(--sc-s-2);
    border-top: 1px solid var(--sc-line-soft);
  }
  .item.first {
    border-top: 0;
  }
  .item.sel {
    background: var(--sc-accent-soft);
  }
  .cb {
    flex: 0 0 auto;
    width: 16px;
    height: 16px;
    margin: 0;
    accent-color: var(--sc-ink);
    cursor: pointer;
  }
  .cb:disabled {
    cursor: not-allowed;
  }
  .what {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .line {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-width: 0;
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink);
  }
  .name.dim {
    color: var(--sc-muted);
  }
  .tag {
    flex: 0 0 auto;
    height: 20px;
    padding: 0 var(--sc-s-2);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-sm);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    line-height: 18px;
    font-weight: var(--sc-fw-regular);
    white-space: nowrap;
  }
  .tag.soft {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    border-color: transparent;
    padding: 0;
  }
  .sub,
  .muted {
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-muted);
  }
  .subrow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-width: 0;
  }
  .sub {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .ib {
    flex: 0 0 auto;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--sc-ink-2);
    cursor: pointer;
  }
  .ib:disabled {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .ib.faint {
    color: var(--sc-faint);
  }
  .fieldwrap {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .label {
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .field:disabled {
    background: var(--sc-surface-2);
    border-color: var(--sc-line-soft);
    cursor: not-allowed;
  }
  .field[aria-invalid='true'] {
    border-color: var(--sc-danger);
  }
  .field.mono {
    font-size: var(--sc-fs-sm);
  }
  .field.num {
    text-align: right;
  }
  .err {
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-danger-ink);
  }
  .err.pad {
    padding-left: 46px;
  }
  .warn {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    border: 1px solid var(--sc-warn-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-warn-soft);
    color: var(--sc-warn-ink);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
  }
  .cats {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .catshead {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-2);
  }
  .catlist {
    display: flex;
    flex-direction: column;
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
  }
  .cat {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--sc-s-1);
    border-top: 1px solid var(--sc-line-soft);
  }
  .cat.first {
    border-top: 0;
  }
  /* the gap where a dragged category would land: the row after the slot gives way (the last row, below it); the
     accent bar sits in the gap. prefers-reduced-motion: the global rule in tokens.css drops the transition */
  .cat {
    position: relative;
    transition:
      margin var(--sc-dur-2) var(--sc-ease),
      opacity var(--sc-dur-1) var(--sc-ease);
  }
  .cat.dragging {
    opacity: 0.45;
  }
  .cat.gap-before {
    margin-top: var(--sc-s-6);
  }
  .cat.gap-after {
    margin-bottom: var(--sc-s-6);
  }
  .cat.gap-before::before,
  .cat.gap-after::after {
    content: '';
    position: absolute;
    left: var(--sc-s-1);
    right: var(--sc-s-1);
    height: 2px;
    border-radius: 1px;
    background: var(--sc-accent);
  }
  .cat.gap-before::before {
    top: calc(var(--sc-s-6) / -2 - 1px);
  }
  .cat.gap-after::after {
    bottom: calc(var(--sc-s-6) / -2 - 1px);
  }
  .catline {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .grip {
    flex: 0 0 auto;
    display: inline-flex;
    color: var(--sc-faint);
    cursor: grab;
  }
  .swatch {
    flex: 0 0 auto;
    width: 12px;
    height: 12px;
    border-radius: var(--sc-r-sm);
  }
  .catname {
    flex: 1 1 auto;
    width: auto;
    height: var(--sc-h-sm);
  }
  .count {
    flex: 0 0 auto;
    min-width: 76px;
    text-align: right;
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .padbox {
    padding: var(--sc-s-2) var(--sc-s-3);
  }
  .gone {
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-warn-ink);
  }
  .ordered {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .ord {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-row);
    color: var(--sc-ink);
    cursor: pointer;
  }
</style>
