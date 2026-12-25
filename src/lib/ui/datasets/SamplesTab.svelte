<!-- The dataset view's Samples tab (docs/contracts/datasets-page.md; Mockups 2026-12-24): one row per sample (sample_id,
     Species and strain, Cells). A sample holds one or more species (infection data: host + parasite), each with an
     optional strain; by default every species in Info › Species in sample, no strain. The cell shows muted chips
     ("Human", "T. gondii · RH"); a click (or the bar "Set species and strain for 3 samples…" on the samples ticked)
     opens a popover: one row per species in Info, a checkbox and a Strain combobox (the strain list, or typed), Cancel
     / Apply. No species in Info: "No species · add them in Info". Kept in the record; the strains also go into obs
     `strain` when every sample has at most one. State: state/datasetsPage.svelte.ts. -->
<script lang="ts">
  import { DSP_TEXT as T } from '../../storage/records';
  import { datasetsPage as dp, type DsRow } from '../../state/datasetsPage.svelte';
  import { fmtInt } from '../../state/clock.svelte';

  let { row }: { row: DsRow } = $props();
  const s = $derived(dp.samples(row));
  const list = $derived(dp.speciesIn(row));
  const keys = $derived(s?.rows.map((r) => r.id) ?? []);
  const pop = $derived(dp.pop?.id === row.id ? dp.pop : null);
  const chipOf = (x: { species: string; strain?: string }) => (x.strain ? `${dp.speciesName(x.species)} · ${x.strain}` : dp.speciesName(x.species));
  const tipOf = (l: { species: string; strain?: string }[]) => l.map((x) => (x.strain ? `${dp.speciesFull(x.species)} · ${x.strain}` : dp.speciesFull(x.species))).join(' + ');

  // a click outside closes it (its cell, clicked again, too: below); Escape: the page's (state/datasetsPage escape())
  function winDown(e: PointerEvent) {
    if (dp.pop && !(e.target as Element | null)?.closest?.('[data-dsv-species-pop], [data-dsv-species], [data-dsv-bulk]')) dp.pop = null;
  }
  function toggle(keys: string[], at: string) {
    if (dp.pop?.id === row.id && dp.pop.at === at) dp.pop = null;
    else dp.openPop(row, keys, at);
  }
</script>

<svelte:window onpointerdown={winDown} />

{#snippet popover()}
  {#if pop}
    <div class="pop" role="dialog" aria-label={T.speciesStrain} tabindex="-1" data-dsv-species-pop>
      {#each pop.rows as p, i (p.species)}
        <div class="prow">
          <label class="chk" title={dp.speciesFull(p.species)}>
            <input type="checkbox" name="pop-species-{i}" checked={p.on} onchange={(e) => (p.on = e.currentTarget.checked)} />
            <span class="ell">{dp.speciesFull(p.species)}</span>
          </label>
          <input class="field" data-sc="field" type="text" name="pop-strain-{i}" list="dsv-pop-strains-{i}" aria-label={`${T.strain} · ${dp.speciesFull(p.species)}`} placeholder={T.strain} value={p.strain} oninput={(e) => ((p.strain = e.currentTarget.value), e.currentTarget.value.trim() && (p.on = true))} />
          <datalist id="dsv-pop-strains-{i}">{#each dp.strainsOf(p.species) as st (st)}<option value={st}></option>{/each}</datalist>
        </div>
      {/each}
      <div class="pfoot">
        <button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={() => (dp.pop = null)}>{T.cancel}</button>
        <button type="button" class="btn btn-sm" data-sc="btn-primary" data-dsv-pop-apply onclick={() => void dp.applyPop(row)}>{T.apply}</button>
      </div>
    </div>
  {/if}
{/snippet}

<div class="form" data-dsv-samples>
  {#if s && s.col && s.rows.length}
    {#if dp.picked.length}
      <div class="bar anchor" data-dsv-samples-bar>
        <button type="button" class="link" data-sc="link" data-dsv-bulk disabled={!list.length} aria-expanded={pop?.at === ''} onclick={() => toggle(dp.picked, '')}>{T.setForN(dp.picked.length)}</button>
        {#if pop?.at === ''}{@render popover()}{/if}
      </div>
    {/if}
    <div class="grid" role="table" aria-label={T.tabSamples}>
      <div class="gr ghead" role="row">
        <span role="columnheader"><input type="checkbox" name="samples-all" aria-label={T.selectAll} checked={dp.picked.length === keys.length} onchange={() => dp.pickAll(keys)} /></span>
        <span role="columnheader" class="mono">{T.sampleId}</span><span role="columnheader">{T.speciesStrain}</span><span role="columnheader" class="num">{T.cellsCol}</span>
      </div>
      {#each s.rows as r (r.id)}
        {@const sp = dp.sampleSpecies(row, r.id)}
        <div class="gr" role="row" data-dsv-sample={r.id}>
          <span role="cell"><input type="checkbox" name="sample-{r.id}" aria-label={T.selectSample(r.id)} checked={dp.picked.includes(r.id)} onchange={() => dp.togglePick(r.id)} /></span>
          <span role="cell" class="mono ell" title={r.id}>{r.id}</span>
          <span role="cell" class="anchor">
            {#if !list.length}
              <button type="button" class="link muted-link" data-sc="link" data-dsv-no-species onclick={() => (dp.tab = 'info')}>{T.noSpeciesInfo}</button>
            {:else}
              <button type="button" class="cellbtn" aria-label={`${T.speciesStrain} · ${r.id}`} aria-expanded={pop?.at === r.id} title={tipOf(sp) || undefined} data-dsv-species={r.id} onclick={() => toggle([r.id], r.id)}>
                {#each sp as x (x.species)}<span class="chip">{chipOf(x)}</span>{:else}<span class="muted">—</span>{/each}
              </button>
              {#if pop?.at === r.id}{@render popover()}{/if}
            {/if}
          </span>
          <span role="cell" class="num sc-num">{fmtInt(r.cells)}</span>
        </div>
      {/each}
    </div>
    <p class="foot-note">{T.samplesFoot(s.rows.length, s.rows.reduce((n, r) => n + r.cells, 0), s.col)}</p>
  {:else}
    <p class="foot-note">{T.noSampleCol}</p>
  {/if}
</div>

<style>
  .form {
    max-width: 760px;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .bar {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-md);
  }
  .anchor {
    position: relative;
    min-width: 0;
  }
  .grid {
    display: flex;
    flex-direction: column;
  }
  .gr {
    display: grid;
    grid-template-columns: var(--sc-h-sm) minmax(0, 2fr) minmax(0, 3fr) var(--sc-w-col-md);
    column-gap: var(--sc-s-3);
    align-items: center;
    min-height: 36px;
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .ghead {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    border-bottom-color: var(--sc-line);
  }
  .cellbtn {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    max-width: 100%;
    min-height: var(--sc-h-sm);
    padding: 0 var(--sc-s-1);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    text-align: left;
    cursor: pointer;
    overflow: hidden;
  }
  .cellbtn:hover {
    background: var(--sc-surface-2);
  }
  .chip {
    flex: 0 1 auto;
    min-width: 0;
    padding: 0 var(--sc-s-1-5);
    border-radius: var(--sc-r-full);
    background: var(--sc-surface-sunk);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .pop {
    position: absolute;
    top: calc(100% + var(--sc-s-1));
    left: 0;
    z-index: 40;
    min-width: 320px;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
  }
  .prow {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: var(--sc-s-2);
    align-items: center;
  }
  .chk {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-width: 0;
    font-size: var(--sc-fs-sm);
  }
  .field {
    height: var(--sc-h-sm);
    min-width: 0;
    font-size: var(--sc-fs-sm);
    text-overflow: ellipsis;
  }
  .pfoot {
    display: flex;
    justify-content: flex-end;
    gap: var(--sc-s-2);
  }
  .btn-sm {
    font-size: var(--sc-fs-sm);
  }
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font: inherit;
    font-size: var(--sc-fs-sm);
    cursor: pointer;
  }
  .link:disabled {
    color: var(--sc-muted);
    cursor: default;
  }
  .muted-link {
    color: var(--sc-muted);
  }
  .mono {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
  }
  .num {
    text-align: right;
  }
  .ell {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .muted {
    color: var(--sc-muted);
  }
  .foot-note {
    margin: 0;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
</style>
