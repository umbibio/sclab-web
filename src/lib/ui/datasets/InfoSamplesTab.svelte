<!-- The Info page's Samples tab (docs/contracts/dataset-info.md §3): "One row per: sample_id ▾" (any categorical cell
     column), "Columns ▾" (Assay, Tissue, Disease, Sex, Donor, Condition by default; Tissue type, Development stage,
     Self-reported ethnicity (human only), Suspension type, Timepoint, Replicate from the menu), "Cell type from:
     leiden_named ▾", then the table: the row value and its cell count, one column per field. Spreadsheet-like: click to
     edit (the popover: label, Ontology ID), Tab / Enter move, paste a TSV block, Ctrl/⌘+D fills down; a header's menu
     has "Set all…" and "Copy from column…". A field that varies within a row shows "Mixed" (muted, italic); editing it
     asks first ("Set Tissue for all 2,140 cells in s1?"). A filled ontology ID shows as a dot ("lung ·
     UBERON:0002048"). State: state/datasetInfo.svelte.ts. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { isModClick } from '../../util/keys';
  import { fmtInt } from '../../state/clock.svelte';
  import { idPlaceholder, INFO_TEXT as T, isMixed } from '../../datasetInfo';
  import { dsInfo } from '../../state/datasetInfo.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import Icon from '../Icon.svelte';
  import OntologyPopover from './OntologyPopover.svelte';
  import { firstTerm } from '../../glossary';
  import { glossaryHover } from '../../state/glossary.svelte';

  const s = $derived(dsInfo.samples);
  const cols = $derived(dsInfo.cols);
  const a = $derived(dsInfo.active);
  const lo = $derived(a && dsInfo.selTo != null ? Math.min(a.row, dsInfo.selTo) : (a?.row ?? -1));
  const hi = $derived(a && dsInfo.selTo != null ? Math.max(a.row, dsInfo.selTo) : (a?.row ?? -1));
  /** the categorical cell columns (Cell type from, Copy from column) */
  const cats = $derived((dataset.summary?.obs ?? []).filter((c) => c.kind === 'categorical' || c.kind === 'text').map((c) => c.name));

  let table = $state<HTMLTableElement | null>(null);
  $effect(() => {
    const f = dsInfo.focus;
    if (!f || dsInfo.tab !== 'samples') return;
    void tick().then(() => {
      (document.querySelector?.(`[data-info-col="${f}"], [data-info-field="${f}"]`) as HTMLElement | null)?.scrollIntoView?.({ block: 'center', inline: 'center' });
      dsInfo.focus = null;
    });
  });

  function onKey(e: KeyboardEvent) {
    if (dsInfo.pop) return; // the popover handles its keys
    const o = { shift: e.shiftKey, mod: isModClick(e) };
    // decided here, synchronously: a preventDefault after the async work would come too late (Tab would move focus,
    // Mod+D bookmark the page); the work itself runs after
    if (dsInfo.handles(e.key, o)) {
      e.preventDefault();
      void dsInfo.key(e.key, o);
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && a) {
      // typing starts editing the cell with that character
      dsInfo.openCell(a.row, cols[a.col].name);
      dsInfo.setPop('label', e.key);
      e.preventDefault();
    }
  }
  function onPaste(e: ClipboardEvent) {
    if (dsInfo.pop) return;
    const t = e.clipboardData?.getData('text/plain');
    if (t && dsInfo.active) {
      e.preventDefault();
      void dsInfo.paste(t);
    }
  }
  function headKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      void dsInfo.applyHead();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      dsInfo.headForm = null;
    }
  }
  function winDown(e: PointerEvent) {
    const t = e.target as Element | null;
    if (dsInfo.headMenu && !t?.closest?.('[data-info-head]')) dsInfo.headMenu = null;
    if (dsInfo.colsMenu && !t?.closest?.('[data-info-cols]')) dsInfo.colsMenu = false;
  }
</script>

<svelte:window onpointerdown={winDown} />

<div class="samples" data-info-samples>
  <div class="bar">
    <label class="pick">
      <span>{T.rowPer}</span>
      <select class="field mono" data-sc="field" name="info-row-per" value={s?.by ?? ''} onchange={(e) => void dsInfo.setBy(e.currentTarget.value)} data-info-by>
        {#if !s}<option value=""></option>{/if}
        {#each dsInfo.rowColumns as c (c)}<option value={c}>{c}</option>{/each}
      </select>
    </label>
    <span class="wrap" data-info-cols>
      <button type="button" class="btn btn-sm" data-sc="btn-ghost" aria-haspopup="menu" aria-expanded={dsInfo.colsMenu} onclick={() => (dsInfo.colsMenu = !dsInfo.colsMenu)}>{T.columns}<Icon name="chevron-down" size={14} /></button>
      {#if dsInfo.colsMenu}
        <div class="menu" role="menu" aria-label={T.columns}>
          {#each dsInfo.offered as c (c.name)}
            <button type="button" class="mi" role="menuitemcheckbox" aria-checked={dsInfo.shown.includes(c.name)} data-info-col-item={c.name} onclick={() => dsInfo.toggleCol(c.name)}><Icon name={dsInfo.shown.includes(c.name) ? 'check' : 'square'} size={14} />{c.label}</button>
          {/each}
        </div>
      {/if}
    </span>
  </div>
  <label class="pick ct" data-info-field="cell_type">
    <span>{T.cellTypeFrom}</span>
    <select class="field mono" data-sc="field" name="info-cell-type-from" value={dsInfo.cellTypeFrom} onchange={(e) => void dsInfo.setCellTypeFrom(e.currentTarget.value)} data-info-cell-type>
      <option value=""></option>
      {#each cats as c (c)}<option value={c}>{c}</option>{/each}
    </select>
  </label>

  {#if dsInfo.ask}
    <div class="ask" role="alertdialog" aria-label={dsInfo.ask.text} data-info-ask>
      <span>{dsInfo.ask.text}</span>
      <span class="acts">
        <button type="button" class="btn btn-sm" data-sc="btn-ghost" onclick={() => dsInfo.cancelAsk()}>{T.cancel}</button>
        <button type="button" class="btn btn-sm" data-sc="btn-primary" onclick={() => void dsInfo.confirmAsk()}>{T.set}</button>
      </span>
    </div>
  {/if}

  {#if !s}
    <p class="muted">{T.noRows}</p>
  {:else}
    <div class="scroll">
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <table bind:this={table} class="grid" tabindex="0" role="grid" aria-label={T.tabSamples} onkeydown={onKey} onpaste={onPaste}>
        <thead>
          <tr>
            <th scope="col" class="mono">{s.by}</th>
            {#each cols as c (c.name)}
              <th scope="col" data-info-col={c.name} data-info-head>
                <span class="hd">
                  <span use:glossaryHover={firstTerm(c.label)}>{c.label}</span>
                  <button type="button" class="hm" data-sc="btn-icon" aria-haspopup="menu" aria-expanded={dsInfo.headMenu === c.name} aria-label="{c.label} ▾" onclick={() => dsInfo.toggleHead(c.name)}><Icon name="chevron-down" size={12} /></button>
                </span>
                {#if dsInfo.headMenu === c.name}
                  <div class="menu" role="menu" aria-label={c.label}>
                    <button type="button" role="menuitem" class="mi" onclick={() => dsInfo.startHead(c.name, 'set')}>{T.setAll}</button>
                    <button type="button" role="menuitem" class="mi" onclick={() => dsInfo.startHead(c.name, 'copy')}>{T.copyFrom}</button>
                  </div>
                {/if}
                {#if dsInfo.headForm?.col === c.name}
                  <div class="menu form" data-info-head-form={dsInfo.headForm.kind}>
                    {#if dsInfo.headForm.kind === 'set'}
                      <!-- svelte-ignore a11y_autofocus -->
                      <input class="field" data-sc="field" name="info-set-all" aria-label={T.setAll} autofocus value={dsInfo.headForm.value} oninput={(e) => dsInfo.setHeadValue(e.currentTarget.value)} onkeydown={headKey} />
                    {:else}
                      <select class="field mono" data-sc="field" name="info-copy-from" aria-label={T.copyFrom} value={dsInfo.headForm.value} onchange={(e) => dsInfo.setHeadValue(e.currentTarget.value)}>
                        <option value=""></option>
                        {#each cats as k (k)}<option value={k}>{k}</option>{/each}
                      </select>
                    {/if}
                    <span class="acts">
                      <button type="button" class="btn btn-sm" data-sc="btn-ghost" onclick={() => (dsInfo.headForm = null)}>{T.cancel}</button>
                      <button type="button" class="btn btn-sm" data-sc="btn-primary" onclick={() => void dsInfo.applyHead()}>{T.apply}</button>
                    </span>
                  </div>
                {/if}
              </th>
            {/each}
          </tr>
        </thead>
        <tbody>
          {#each s.rows as r, i (r.key)}
            <tr>
              <th scope="row" class="rk"><span class="mono">{r.key}</span><span class="n">{fmtInt(r.n)}</span></th>
              {#each cols as c, j (c.name)}
                {@const v = dsInfo.cell(i, c.name)}
                {@const tip = dsInfo.dotTip(i, c)}
                {@const on = a?.col === j && i >= lo && i <= hi}
                <td class:on class:cur={a?.row === i && a?.col === j} data-info-cell="{r.key}:{c.name}" onclick={(e) => (e.shiftKey ? dsInfo.focusCell(i, j, true) : dsInfo.openCell(i, c.name))}>
                  {#if isMixed(v)}<span class="mixed">{T.mixed}</span>{:else}<span>{v ?? ''}</span>{/if}
                  {#if tip}<span class="dot" title={tip} aria-label={tip} data-info-dot></span>{/if}
                  {#if dsInfo.pop?.row === i && dsInfo.pop.col === c.name}<OntologyPopover label={c.label} values={c.values} placeholder={idPlaceholder(c.name)} />{/if}
                </td>
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</div>

<style>
  .samples {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    min-height: 0;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: var(--sc-s-4);
  }
  .pick {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--sc-fs-sm);
  }
  .pick .field {
    width: auto;
    min-width: 140px;
  }
  .wrap {
    position: relative;
  }
  .menu {
    position: absolute;
    top: calc(100% + 2px);
    left: 0;
    z-index: 30;
    min-width: 180px;
    display: flex;
    flex-direction: column;
    padding: var(--sc-s-1);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
    font-weight: normal;
    text-align: left;
  }
  .menu.form {
    gap: 6px;
    padding: var(--sc-s-2);
    min-width: 220px;
  }
  .mi {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    font-size: var(--sc-fs-sm);
    text-align: left;
    cursor: pointer;
  }
  .mi:hover {
    background: var(--sc-hover, var(--sc-surface-2));
  }
  .ask {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sc-s-3);
    padding: var(--sc-s-2) var(--sc-s-3);
    border: 1px solid var(--sc-warn);
    border-radius: var(--sc-r-md);
    background: var(--sc-warn-bg, var(--sc-surface-2));
    font-size: var(--sc-fs-sm);
  }
  .acts {
    display: flex;
    justify-content: flex-end;
    gap: var(--sc-s-2);
  }
  .scroll {
    overflow: auto;
    scrollbar-gutter: stable;
  }
  .grid {
    border-collapse: collapse;
    font-size: var(--sc-fs-sm);
    outline: none;
  }
  th,
  td {
    position: relative;
    padding: 4px var(--sc-s-3);
    border: 1px solid var(--sc-line-soft);
    white-space: nowrap;
    text-align: left;
  }
  thead th {
    background: var(--sc-surface-2);
    color: var(--sc-muted);
    font-weight: var(--sc-fw-medium);
  }
  .hd {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .hm {
    width: 18px;
    height: 18px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  td {
    min-width: 110px;
    cursor: cell;
  }
  td.on {
    background: var(--sc-accent-bg, var(--sc-surface-2));
  }
  td.cur {
    outline: 2px solid var(--sc-accent);
    outline-offset: -2px;
  }
  .rk {
    display: flex;
    justify-content: space-between;
    gap: var(--sc-s-3);
    font-weight: normal;
  }
  .n {
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
  }
  .mixed {
    color: var(--sc-muted);
    font-style: italic;
  }
  .dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-left: 6px;
    border-radius: 50%;
    background: var(--sc-accent);
    vertical-align: middle;
  }
  .muted {
    color: var(--sc-muted);
  }
  .mono {
    font-family: var(--sc-font-mono, monospace);
  }
</style>
