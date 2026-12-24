<!-- The dataset view's Samples tab (docs/contracts/datasets-page.md; Mockups 2026-12-24): one row per sample (sample_id,
     Species, Strain, Cells). Species is a select from Info › Species in sample (one species: every sample has it, plain
     text); Strain a combobox from that species' strains, or typed new; both save on blur. Ticked rows show the bar "Set
     species and strain for 3 samples…". The open dataset's strain goes through sclab's Edit Dataset Info (obs strain);
     another one's is kept in its record and written on its next load; the species of each sample is kept in the record.
     State: state/datasetsPage.svelte.ts. -->
<script lang="ts">
  import { DSP_TEXT as T } from '../../storage/records';
  import { datasetsPage as dp, type DsRow } from '../../state/datasetsPage.svelte';
  import { genomeStore } from '../../state/genomes.svelte';
  import { fmtInt } from '../../state/clock.svelte';

  let { row }: { row: DsRow } = $props();
  const s = $derived(dp.samples(row));
  const reg = $derived(genomeStore.reg);
  const list = $derived(dp.speciesIn(row));
  const many = $derived(list.length > 1);
  const keys = $derived(s?.rows.map((r) => r.id) ?? []);
  const orgName = (id: string) => reg.organisms.find((o) => o.id === id)?.name ?? id;
  const strainsOf = (org: string) => (org ? reg.strains.filter((x) => x.organism === org) : reg.strains.filter((x) => list.some((o) => o.organism === x.organism)));
</script>

<div class="form" data-dsv-samples>
  {#if s && s.col && s.rows.length}
    {#if dp.picked.length}
      <div class="bar" role="group" aria-label={T.setForN(dp.picked.length)} data-dsv-samples-bar>
        {#if dp.bulk}
          {@const b = dp.bulk}
          {#if many}
            <select class="field" data-sc="field" name="bulk-species" aria-label={T.species} value={b.species} onchange={(e) => (b.species = e.currentTarget.value)}>
              <option value="">{T.notSet}</option>
              {#each list as o (o.organism)}<option value={o.organism}>{orgName(o.organism)}</option>{/each}
            </select>
          {/if}
          <input class="field" data-sc="field" type="text" name="bulk-strain" list="dsv-strains-bulk" aria-label={T.strain} placeholder={T.strain} value={b.strain} oninput={(e) => (b.strain = e.currentTarget.value)} />
          <datalist id="dsv-strains-bulk">{#each strainsOf(b.species || (list.length === 1 ? list[0].organism : '')) as st (st.id)}<option value={st.name}></option>{/each}</datalist>
          <button type="button" class="btn btn-sm" data-sc="btn-primary" data-dsv-bulk-apply onclick={() => void dp.applyBulk(row)}>{T.apply}</button>
          <button type="button" class="btn btn-sm" data-sc="btn-secondary" onclick={() => (dp.bulk = null)}>{T.cancel}</button>
        {:else}
          <button type="button" class="link" data-sc="link" data-dsv-bulk onclick={() => (dp.bulk = { species: '', strain: '' })}>{T.setForN(dp.picked.length)}</button>
        {/if}
      </div>
    {/if}
    <div class="grid" role="table" aria-label={T.tabSamples}>
      <div class="gr ghead" role="row">
        <span role="columnheader"><input type="checkbox" name="samples-all" aria-label={T.selectAll} checked={dp.picked.length === keys.length} onchange={() => dp.pickAll(keys)} /></span>
        <span role="columnheader" class="mono">{T.sampleId}</span><span role="columnheader">{T.species}</span><span role="columnheader">{T.strain}</span><span role="columnheader" class="num">{T.cellsCol}</span>
      </div>
      {#each s.rows as r (r.id)}
        {@const sp = dp.sampleSpecies(row, r.id)}
        <div class="gr" role="row" data-dsv-sample={r.id}>
          <span role="cell"><input type="checkbox" name="sample-{r.id}" aria-label={T.selectSample(r.id)} checked={dp.picked.includes(r.id)} onchange={() => dp.togglePick(r.id)} /></span>
          <span role="cell" class="mono ell" title={r.id}>{r.id}</span>
          <span role="cell" class="ell">
            {#if many}
              <select class="field cellf" data-sc="field" name="species-{r.id}" aria-label={T.species} value={sp} onchange={(e) => dp.setSampleSpecies(row, [r.id], e.currentTarget.value)}>
                <option value="">{T.notSet}</option>
                {#each list as o (o.organism)}<option value={o.organism}>{orgName(o.organism)}</option>{/each}
              </select>
            {:else if sp}<span title={orgName(sp)}>{orgName(sp)}</span>
            {:else}<span class="muted">—</span>{/if}
          </span>
          <span role="cell">
            <input class="field cellf" data-sc="field" type="text" name="strain-{r.id}" list="dsv-strains-{r.id}" aria-label={`${T.strain} · ${r.id}`} value={r.strain} title={r.strain || undefined} onchange={(e) => void dp.setSampleStrain(row, [r.id], e.currentTarget.value)} />
            <datalist id="dsv-strains-{r.id}">{#each strainsOf(sp) as st (st.id)}<option value={st.name}></option>{/each}</datalist>
          </span>
          <span role="cell" class="num">{fmtInt(r.cells)}</span>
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
  .grid {
    display: flex;
    flex-direction: column;
  }
  .gr {
    display: grid;
    grid-template-columns: var(--sc-h-sm) minmax(0, 2fr) minmax(0, 1.5fr) minmax(0, 1.5fr) var(--sc-w-col-md);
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
  .field {
    height: var(--sc-h-sm);
    min-width: 0;
    font-size: var(--sc-fs-sm);
    text-overflow: ellipsis;
  }
  .cellf {
    width: 100%;
    box-sizing: border-box;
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
