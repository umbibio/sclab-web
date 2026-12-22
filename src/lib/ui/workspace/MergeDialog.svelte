<!-- Merge datasets (LayoutB.dc.html dialog "merge", requirements §4.13), 600 px. A table of every dataset: checkbox,
     name (+ "Not loaded"; checked, "· loads from source"), cells × genes, the value in the label column (defaults to the
     name; must differ). Label column (default sample, becomes the batch key), New name (default merged), Genes (Shared
     genes only | All genes · missing as 0), Equalize depth (binomial thinning to the lowest median counts). Preview runs
     the memory check first (peak = inputs × 1.8 inner, × 2.4 outer, against the memory free after the app's baseline),
     then reads the inputs not in memory and shows sclab's merge preview per dataset, the columns only some inputs have
     (both joins keep them), the memory line and the warnings.
     Any change drops the preview; Create needs one without blocking errors. A Jupyter kernel: the datasets in its memory
     are checked by default and read where they are; the memory line counts the kernel's free memory (its limit minus the
     live datasets), and too little asks to unload others first ("Not enough kernel memory"). -->
<script lang="ts">
  import { fmtCount } from '../../nb';
  import { fmtInt } from '../../state/clock.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { BACKING_TEXT } from '../../storage/backing';
  import type { MergeRow } from '../../backend';
  import { gb } from '../../sizing';
  import Icon from '../Icon.svelte';
  import GlossaryText from '../common/GlossaryText.svelte';
  import { glossaryScope } from '../../state/glossary.svelte';

  glossaryScope();

  const m = $derived(datasets.merge);
  const chk = $derived(datasets.mergeCheck());
  const shown = $derived(datasets.mergeShown);
  const pv = $derived(shown?.preview ?? null);
  const mem = $derived(shown?.mem ?? null);
  const tooBig = $derived(!!mem && mem.need > mem.free);
  const low = $derived(datasets.lowMedian);
  const block = $derived(datasets.block);

  const dash = (v: number) => (v ? fmtInt(v) : '–');
  const num = (v: number | null) => (v == null ? '–' : fmtInt(Math.round(v)));
  const METRICS: { label: string; text: (r: MergeRow) => string; warn?: (r: MergeRow) => boolean }[] = [
    { label: 'Cells', text: (r) => fmtInt(r.n_obs) },
    { label: 'Genes', text: (r) => fmtInt(r.n_vars) },
    { label: 'ID kind', text: (r) => r.id_kind },
    { label: 'Genes dropped', text: (r) => dash(r.genes_dropped) },
    { label: 'Genes filled', text: (r) => dash(r.genes_filled) },
    { label: 'Counts check', text: (r) => r.counts, warn: (r) => r.counts !== 'Integer' },
    { label: 'Median counts', text: (r) => num(r.median_counts) },
    { label: 'Median genes', text: (r) => num(r.median_genes) },
    { label: 'Depth ratio', text: (r) => (r.depth_ratio == null ? '–' : `${r.depth_ratio.toFixed(1)}×`), warn: (r) => (r.depth_ratio ?? 0) >= 2 },
  ];

  const sumHead = $derived(
    pv && m
      ? `${fmtCount(pv.n_obs, 'cell')} · ${m.join === 'inner' ? `${fmtInt(pv.shared_genes)}\u00a0shared genes` : `${fmtCount(pv.union_genes, 'gene')} (${fmtInt(pv.shared_genes)}\u00a0shared)`} · ${fmtCount(pv.datasets.length, 'sample')}`
      : '',
  );
  const sumSub = $derived(pv && m ? `${m.join === 'inner' ? 'Inner join' : 'All genes · missing as 0'} · label column ${pv.label}${m.equal ? ' · depth equalized' : ''}` : '');
  const labelShown = $derived(m?.label.trim() || 'sample');
  // obs columns only some inputs have: the merge keeps them, the first 3 shown, the rest behind "and N more"
  const partial = $derived(Object.entries(pv?.columns_partial ?? {}).map(([column, values]) => ({ column, text: `${column} · only in ${values.join(', ')} · missing for the others` })));
  const PARTIAL_SHOWN = 3;

  function toggle(id: string) {
    if (!m) return;
    const sel = { ...m.sel };
    if (sel[id]) delete sel[id];
    else sel[id] = true;
    datasets.setMerge({ sel });
  }

  function setVal(id: string, v: string) {
    if (m) datasets.setMerge({ vals: { ...m.vals, [id]: v } });
  }

  function valBad(id: string): boolean {
    if (!m?.sel[id]) return false;
    const v = (m.vals[id] ?? '').trim();
    return !v || chk.recs.some((o) => o.id !== id && (m.vals[o.id] ?? o.name).trim() === v);
  }

  function winKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      datasets.closeMerge();
    }
  }
</script>

<svelte:window onkeydowncapture={winKey} />

{#if m}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-merge-title" tabindex="-1">
      <div class="head">
        <h2 id="sc-merge-title">Merge datasets</h2>
        <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => datasets.closeMerge()}>
          <Icon name="x" size={16} />
        </button>
      </div>
      <div class="body">
        <div class="table" role="group" aria-label="Datasets to merge">
          <div class="trow thead" role="row">
            <span aria-hidden="true"></span><span>Dataset</span><span class="r">Cells × genes</span><span>Value in {labelShown}</span>
          </div>
          {#each datasets.list as d (d.id)}
            {@const on = !!m.sel[d.id]}
            {@const notLoaded = d.copy == null && d.id !== datasets.currentId && !datasets.isLive(d)}
            {@const shape = datasets.shapeOf(d)}
            <div class="trow" role="row">
              <input name="merge-use-{d.id}" type="checkbox" class="cb" checked={on} aria-label="Merge {d.name}" onchange={() => toggle(d.id)} />
              <span class="dname" title={d.name}>
                <span class="nm">{d.name}</span>
                {#if notLoaded}
                  <span class="tagline"><span class="tag">Not loaded</span>{#if on}<span class="loads">· loads from source</span>{/if}</span>
                {/if}
              </span>
              <span class="dims">{fmtInt(shape[0])} × {fmtInt(shape[1])}</span>
              <input
                name="merge-value-{d.id}"
                class="field sm"
                class:bad={valBad(d.id)}
                data-sc="field"
                type="text"
                value={m.vals[d.id] ?? d.name}
                disabled={!on}
                aria-label="Value for {d.name}"
                aria-invalid={valBad(d.id)}
                spellcheck="false"
                oninput={(e) => setVal(d.id, (e.currentTarget as HTMLInputElement).value)}
              />
            </div>
          {/each}
        </div>
        {#if chk.few}<span class="err" role="alert">Choose at least 2 datasets</span>{/if}
        {#if chk.empty || chk.dup}<span class="err" role="alert">{chk.empty ? 'Values required' : 'Values must differ'}</span>{/if}

        <div class="two">
          <label class="fld">
            Label column
            <input
              name="merge-label"
              class="field sm mono"
              data-sc="field"
              type="text"
              value={m.label}
              aria-invalid={!!chk.labelErr}
              spellcheck="false"
              oninput={(e) => datasets.setMerge({ label: (e.currentTarget as HTMLInputElement).value })}
            />
            {#if chk.labelErr}<span class="err" role="alert">{chk.labelErr}</span>{/if}
            <span class="hint">Becomes the batch key</span>
          </label>
          <label class="fld">
            New name
            <input
              name="merge-name"
              class="field sm"
              data-sc="field"
              type="text"
              value={m.name}
              aria-invalid={!!chk.nameErr}
              spellcheck="false"
              oninput={(e) => datasets.setMerge({ name: (e.currentTarget as HTMLInputElement).value })}
            />
            {#if chk.nameErr}<span class="err" role="alert">{chk.nameErr}</span>{/if}
          </label>
        </div>

        <div class="two">
          <div class="grp" role="radiogroup" aria-label="Genes">
            <span class="glabel">Genes</span>
            <label class="opt"><input type="radio" class="cb" name="mg-join" checked={m.join === 'inner'} onchange={() => datasets.setMerge({ join: 'inner' })} /> Shared genes only</label>
            <label class="opt"><input type="radio" class="cb" name="mg-join" checked={m.join === 'outer'} onchange={() => datasets.setMerge({ join: 'outer' })} /> All genes · missing as 0</label>
          </div>
          <div class="grp">
            <span class="glabel">Depth</span>
            <label class="opt eq">
              <input name="merge-equal" type="checkbox" class="cb" checked={m.equal} onchange={() => datasets.setMerge({ equal: !m.equal })} />
              <span class="eqtext"
                ><GlossaryText text="Equalize depth" /><span class="hint">Binomial thinning to the lowest median counts{low != null ? ` (${fmtInt(Math.round(low))})` : ''}</span></span
              >
            </label>
          </div>
        </div>

        {#if m.busy || m.error || shown}
          <div class="preview" role="region" aria-label="Preview">
            {#if m.busy}
              <span class="busy" role="status"><Icon name="loader-circle" size={14} spin style="color:var(--sc-run)" />{m.busy}</span>
            {:else if m.error}
              <div class="perr" role="alert">
                <Icon name="circle-alert" size={16} /><span>{m.error}</span>
                {#if m.locate}
                  {@const id = m.locate}
                  <button type="button" class="btn locate" data-sc="btn-secondary" data-ds-locate onclick={() => void datasets.locate(id, () => void datasets.previewMerge())}>{BACKING_TEXT.locate}</button>
                {/if}
              </div>
            {:else if tooBig && mem}
              <div class="perr" role="alert"><Icon name="circle-alert" size={16} /><span>Likely too large · about {gb(mem.need)} needed · {gb(mem.free)} free</span></div>
            {:else if pv}
              <div class="sum">
                <strong>{sumHead}</strong>
                <span class="hint">{sumSub}</span>
              </div>
              <div class="grid-wrap" role="table" aria-label="Inputs">
                <div class="grid ghead" role="row" style="grid-template-columns:128px repeat({pv.datasets.length},minmax(0,1fr))">
                  <span role="columnheader"></span>
                  {#each pv.datasets as r (r.key)}<span role="columnheader" class="gcell" title={r.name}>{r.name}</span>{/each}
                </div>
                {#each METRICS as row (row.label)}
                  <div class="grid gline" role="row" style="grid-template-columns:128px repeat({pv.datasets.length},minmax(0,1fr))">
                    <span role="rowheader" class="mlabel">{row.label}</span>
                    {#each pv.datasets as r (r.key)}<span role="cell" class="gval" class:warn={row.warn?.(r)}>{row.text(r)}</span>{/each}
                  </div>
                {/each}
              </div>
              {#if partial.length}
                <div class="partial" role="group" aria-label="Columns only in some datasets">
                  {#each partial.slice(0, PARTIAL_SHOWN) as q (q.column)}<span>{q.text}</span>{/each}
                  {#if partial.length > PARTIAL_SHOWN}
                    <details>
                      <summary>· and {partial.length - PARTIAL_SHOWN} more</summary>
                      {#each partial.slice(PARTIAL_SHOWN) as q (q.column)}<span>{q.text}</span>{/each}
                    </details>
                  {/if}
                </div>
              {/if}
              {#if mem}
                <span role="status" class="memline" class:warn={mem.warn}>Memory · peak about {gb(mem.need)} · {gb(mem.free)} free{mem.warn ? ' · may run out of memory' : ''}</span>
              {/if}
              {#if pv.errors.length}
                <ul class="issues" aria-label="Errors">
                  {#each pv.errors as q (q)}<li class="perr"><Icon name="circle-alert" size={16} /><span>{q}</span></li>{/each}
                </ul>
              {/if}
              {#if pv.warnings.length}
                <ul class="issues" aria-label="Warnings">
                  {#each pv.warnings as q (q)}<li class="pwarn"><Icon name="triangle-alert" size={16} /><span>{q}</span></li>{/each}
                </ul>
              {/if}
            {/if}
          </div>
        {/if}
      </div>
      <div class="foot">
        <span class="msg">{chk.canPreview && !shown && !m.busy ? 'Preview before creating' : ''}</span>
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => datasets.closeMerge()}>Cancel</button>
        <button
          type="button"
          class="btn"
          data-sc="btn-secondary"
          aria-disabled={!chk.canPreview || !!m.busy || !!block}
          title={block || undefined}
          onclick={() => void datasets.previewMerge()}>Preview</button
        >
        <button
          type="button"
          class="btn"
          data-sc="btn-primary"
          aria-disabled={!datasets.canCreate}
          title={block || undefined}
          onclick={() => void datasets.createMerge()}>Create</button
        >
      </div>
    </div>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 64px;
    box-sizing: border-box;
    background: var(--sc-scrim);
    cursor: default;
    text-align: left;
    white-space: normal;
  }
  .dlg {
    width: 600px;
    max-width: calc(100% - 32px);
    max-height: calc(100vh - 96px);
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    outline: none;
    color: var(--sc-ink);
  }
  .head {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  h2 {
    flex: 1 1 auto;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding: var(--sc-s-4);
  }
  .table {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .trow {
    display: grid;
    grid-template-columns: 28px minmax(0, 1fr) 104px 128px;
    align-items: center;
    column-gap: var(--sc-s-2);
    min-height: 36px;
    padding: var(--sc-s-1) var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
  }
  .thead {
    min-height: 0;
    padding-top: var(--sc-s-2);
    padding-bottom: var(--sc-s-2);
    border-top: 0;
    background: var(--sc-surface-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-muted);
  }
  .r {
    text-align: right;
  }
  .cb {
    margin: 0;
    width: 16px;
    height: 16px;
    accent-color: var(--sc-ink);
  }
  /* the name wraps (two similar names stay apart); the Not loaded tag on its own line under it */
  .dname {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    min-width: 0;
    padding: 2px 0;
    font-weight: var(--sc-fw-medium);
  }
  .nm {
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  .tagline {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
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
  }
  .loads {
    flex: 0 0 auto;
    white-space: nowrap;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    font-weight: var(--sc-fw-regular);
  }
  .dims {
    text-align: right;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .field.sm {
    height: 28px;
  }
  .field:disabled {
    color: var(--sc-faint);
    background: var(--sc-surface-sunk);
  }
  .field.bad,
  .field[aria-invalid='true'] {
    border-color: var(--sc-danger);
  }
  .err {
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-danger-ink);
  }
  .two {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: var(--sc-s-3);
    align-items: start;
  }
  .fld {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    font-weight: var(--sc-fw-medium);
  }
  .hint {
    font-size: var(--sc-fs-sm);
    line-height: 16px;
    color: var(--sc-muted);
    font-weight: var(--sc-fw-regular);
  }
  .grp {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .glabel {
    font-weight: var(--sc-fw-medium);
  }
  .opt {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-row);
    cursor: pointer;
  }
  .opt.eq {
    align-items: flex-start;
    padding-top: 7px;
    line-height: 18px;
  }
  .opt.eq .cb {
    margin-top: 1px;
  }
  .eqtext {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .preview {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface-2);
    border: 1px solid var(--sc-line-soft);
  }
  .busy {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    color: var(--sc-ink-2);
  }
  .sum {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .sum strong {
    font-weight: var(--sc-fw-semibold);
    font-variant-numeric: tabular-nums;
  }
  .grid-wrap {
    flex: 0 0 auto;
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    padding: 0 var(--sc-s-3);
  }
  .grid {
    display: grid;
    align-items: center;
    column-gap: var(--sc-s-2);
  }
  .ghead {
    min-height: 28px;
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-muted);
  }
  .gline {
    min-height: 24px;
    border-top: 1px solid var(--sc-line-soft);
  }
  .gcell {
    text-align: right;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .mlabel {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .gval {
    text-align: right;
    font-variant-numeric: tabular-nums;
    color: var(--sc-ink);
  }
  .gval.warn {
    color: var(--sc-warn-ink);
  }
  .partial,
  .partial details {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .partial {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
    overflow-wrap: anywhere;
  }
  .partial summary {
    list-style: none;
    cursor: pointer;
  }
  .partial summary::-webkit-details-marker {
    display: none;
  }
  .partial summary:hover {
    color: var(--sc-ink);
    text-decoration: underline;
  }
  .memline {
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
  .memline.warn {
    color: var(--sc-warn-ink);
  }
  .issues {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .perr,
  .pwarn {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-2);
    font-size: var(--sc-fs-sm);
    line-height: 16px;
  }
  .perr {
    color: var(--sc-danger-ink);
    font-weight: var(--sc-fw-medium);
  }
  .locate {
    margin-left: auto;
    flex: 0 0 auto;
  }
  .pwarn {
    color: var(--sc-warn-ink);
  }
  .perr :global(svg),
  .pwarn :global(svg) {
    flex: 0 0 auto;
  }
  .foot {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
  }
  .msg {
    flex: 1 1 auto;
    font-size: var(--sc-fs-sm);
    color: var(--sc-muted);
  }
</style>
