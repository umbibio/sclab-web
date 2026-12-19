<!-- Export cells table (docs/contracts/feedback-2026-12-17-ui.md §2), from the Cells tab's Export…: on a merged dataset
     "Samples" (a checklist with each sample's cells and All; "3 of 5 samples · 8,200 cells"); "Columns" (All / None, a
     filter field above 12 columns; the barcode first, always included and locked); on a merged dataset "Barcodes"
     Original | Merged (Original by default, its muted note; not kept for this merge: Original disabled with its
     tooltip); with Original and more than one sample the sample column is on and locked. The file name follows its
     default ("<dataset>_cells.csv", "<sample>_cells.csv" for one sample) until edited. Cancel / Download. State:
     state/cellsExport.svelte.ts. -->
<script lang="ts">
  import { fmtInt } from '../../state/clock.svelte';
  import { cellsExport, CX_TEXT as T, type CellsExportForm } from '../../state/cellsExport.svelte';
  import Icon from '../Icon.svelte';

  let { form: f }: { form: CellsExportForm } = $props();

  let dlg = $state<HTMLDivElement | null>(null);
  $effect(() => dlg?.focus());

  function winKey(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    cellsExport.close();
  }
</script>

<svelte:window onkeydowncapture={winKey} />

<div class="scrim">
  <div bind:this={dlg} class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-cx-title" tabindex="-1">
    <div class="head">
      <h2 id="sc-cx-title">{T.title}</h2>
      <button type="button" data-sc="btn-icon" class="icon-btn" aria-label="Close" title="Close" onclick={() => cellsExport.close()}>
        <Icon name="x" size={16} />
      </button>
    </div>
    <div class="body">
      {#if f.hasSamples}
        <div class="sec" role="group" aria-labelledby="sc-cx-samples" data-cx="samples">
          <span id="sc-cx-samples" class="rlabel">{T.samples}</span>
          <div class="list">
            <label class="crow all">
              <input type="checkbox" name="cx-samples-all" checked={f.allSamples} indeterminate={!f.allSamples && f.samples.length > 0} onchange={(e) => f.setAllSamples(e.currentTarget.checked)} />
              <span class="cname">{T.all}</span>
            </label>
            {#each f.info.samples as s (s.value)}
              <label class="crow">
                <input type="checkbox" name="cx-sample" value={s.value} checked={f.samples.includes(s.value)} onchange={(e) => f.toggleSample(s.value, e.currentTarget.checked)} />
                <span class="cname mono">{s.value}</span>
                <span class="cnum">{fmtInt(s.n)}</span>
              </label>
            {/each}
          </div>
          <p class="hint" role="status" data-cx="summary">{f.summary}</p>
        </div>
      {/if}

      <div class="sec" role="group" aria-labelledby="sc-cx-columns" data-cx="columns">
        <div class="shead">
          <span id="sc-cx-columns" class="rlabel">{T.columns}</span>
          <span class="grow"></span>
          <button type="button" class="btn btn-sm" data-sc="btn-ghost" onclick={() => f.setCols(true)}>{T.all}</button>
          <button type="button" class="btn btn-sm" data-sc="btn-ghost" onclick={() => f.setCols(false)}>{T.none}</button>
        </div>
        {#if f.showFilter}
          <input
            name="cx-filter"
            type="search"
            class="field"
            data-sc="field"
            placeholder={T.filter}
            aria-label={T.filter}
            autocomplete="off"
            value={f.filter}
            oninput={(e) => (f.filter = e.currentTarget.value)}
          />
        {/if}
        <div class="list">
          <label class="crow locked" title={T.always}>
            <input type="checkbox" name="cx-col-barcode" checked disabled />
            <span class="cname mono">{T.barcode}</span>
            <Icon name="lock" size={12} />
          </label>
          {#each f.shownCols as c (c)}
            {@const forced = c === f.forced}
            <label class="crow" class:locked={forced} title={forced ? T.forced : undefined}>
              <input type="checkbox" name="cx-col" value={c} checked={f.isOn(c)} disabled={forced} onchange={(e) => f.toggleCol(c, e.currentTarget.checked)} />
              <span class="cname mono">{c}</span>
              {#if forced}<Icon name="lock" size={12} />{/if}
            </label>
          {:else}
            <p class="hint empty">{T.noColumns}</p>
          {/each}
        </div>
      </div>

      {#if f.merged}
        <div class="sec" data-cx="barcodes">
          <div role="radiogroup" aria-label={T.barcodes} class="row">
            <span class="rlabel">{T.barcodes}</span>
            <div class="seg">
              <span class="segwrap" title={f.info.original ? undefined : T.notKept}>
                <button type="button" role="radio" data-sc="seg" aria-checked={f.barcodes === 'original'} class:on={f.barcodes === 'original'} disabled={!f.info.original} onclick={() => f.setBarcodes('original')}>{T.original}</button>
              </span>
              <button type="button" role="radio" data-sc="seg" aria-checked={f.barcodes === 'merged'} class:on={f.barcodes === 'merged'} onclick={() => f.setBarcodes('merged')}>{T.merged}</button>
            </div>
          </div>
          {#if f.info.original}<p class="hint">{T.originalNote}</p>{/if}
        </div>
      {/if}

      <label class="lbl">
        {T.fileName}
        <input name="cx-file" class="field mono" data-sc="field" value={f.fileName} oninput={(e) => f.setName(e.currentTarget.value)} />
      </label>
    </div>
    <div class="foot">
      <button type="button" class="btn" data-sc="btn-secondary" onclick={() => cellsExport.close()}>{T.cancel}</button>
      <button type="button" class="btn" data-sc="btn-primary" disabled={!!f.blocked || f.busy} title={f.blocked || undefined} onclick={() => void cellsExport.download()}>{T.download}</button>
    </div>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: 72px 0 var(--sc-s-6);
    box-sizing: border-box;
    background: var(--sc-scrim);
    cursor: default;
    text-align: left;
    white-space: normal;
  }
  .dlg {
    width: 480px;
    max-width: calc(100% - 32px);
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    box-shadow: var(--sc-shadow-2);
    outline: none;
    color: var(--sc-ink);
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  h2 {
    flex: 1 1 auto;
    min-width: 0;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .body {
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-4);
  }
  .sec {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
  }
  .shead {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .grow {
    flex: 1 1 auto;
  }
  .rlabel {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .list {
    max-height: 200px;
    overflow-y: auto;
    scrollbar-gutter: stable;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
  }
  .crow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-row);
    padding: 0 var(--sc-s-3);
    border-top: 1px solid var(--sc-line-soft);
    cursor: pointer;
    color: var(--sc-ink);
  }
  .crow:first-child {
    border-top: 0;
  }
  .crow.all {
    background: var(--sc-surface-2);
    font-weight: var(--sc-fw-medium);
  }
  .crow.locked {
    color: var(--sc-muted);
    cursor: default;
  }
  .cname {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .mono {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
  }
  .cnum {
    color: var(--sc-muted);
    font-variant-numeric: tabular-nums;
  }
  .row {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
  }
  .seg {
    display: inline-flex;
    align-items: stretch;
    box-sizing: border-box;
    height: var(--sc-h-md);
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .segwrap {
    display: inline-flex;
  }
  .seg button {
    box-sizing: border-box;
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
  .seg > button,
  .seg > .segwrap + button {
    border-left: 1px solid var(--sc-line-strong);
  }
  .seg button.on {
    background: var(--sc-ink);
    color: var(--sc-on-accent);
    font-weight: var(--sc-fw-semibold);
  }
  .seg button:disabled {
    background: var(--sc-surface-2);
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .hint {
    margin: 0;
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-body);
    color: var(--sc-muted);
  }
  .empty {
    padding: var(--sc-s-2) var(--sc-s-3);
  }
  .lbl {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .lbl .field {
    width: 100%;
    box-sizing: border-box;
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
  }
</style>
