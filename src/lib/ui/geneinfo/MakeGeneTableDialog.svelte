<!-- Make gene table (docs/contracts/gene-info.md §2): the GFF / GTF at the top (monospace; none given: a list of the ones
     the backend reads), Genome (grouped select, the dashed suggestion) and Release (combo box) for the link to a release,
     Feature type (with counts), ID from (with a sample cut to one short line; not the description attributes; amber
     repeats line), Columns (fill %, checked
     over 50%; one "Description" row whatever the source, muted "from <source>"; Location off), the first 5 rows (the
     Description last, filling the width left, 120-320 px, its full text in a tooltip), File name, Cancel / Save table / Save and attach (a dataset open; with a
     release that has a table: the replace question in the footer). Large
     files: "Reading 120 of 340 MB" with a bar. State: state/geneTable.svelte.ts (one MakeGeneTable per opening). -->
<script lang="ts">
  import { isNumberText } from '../../nb';
  import { DESCRIPTION, GENE_TABLE_TEXT as G, geneTable } from '../../state/geneTable.svelte';
  import { geneInfoUi, type MakeSource } from '../../state/geneInfo.svelte';
  import { genomeForm } from '../../state/genomes.svelte';
  import ProgressBar from '../common/ProgressBar.svelte';
  import Icon from '../Icon.svelte';

  const ADD = '__add-genome__';
  let { source, fromAttach }: { source: MakeSource | null; fromAttach: boolean } = $props();
  const d = $derived(geneTable.of(geneInfoUi.make ?? { source, fromAttach }));

  function pickGenome(e: Event & { currentTarget: HTMLSelectElement }) {
    const v = e.currentTarget.value;
    if (v === ADD) {
      e.currentTarget.value = d.genome;
      d.addGenome();
    } else d.setGenome(v);
  }

  function esc(e: KeyboardEvent) {
    // the Add genome… dialog on top closes first, then the replace question
    if (e.key === 'Escape' && !genomeForm.draft) {
      e.preventDefault();
      e.stopPropagation();
      if (d.confirm) d.cancelConfirm();
      else d.close();
    }
  }
</script>

<svelte:window onkeydowncapture={esc} />

<div class="scrim">
  <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-gt-title" tabindex="-1" data-make-gene-table>
    <div class="dhead">
      <h2 id="sc-gt-title">{G.title}</h2>
      <button type="button" data-sc="btn-icon" class="icon-btn" aria-label={G.close} title={G.close} onclick={() => d.close()}><Icon name="x" size={16} /></button>
    </div>
    <div class="dbody">
      {#if d.source}
        <div class="src mono" data-gt-source>{d.source.name}</div>
      {:else}
        <div class="lbl" role="group" aria-label={G.pick}>
          {G.pick}
          {#if d.choices.length}
            <ul class="picks" data-gt-picks>
              {#each d.choices as c (c.path)}
                <li><button type="button" class="pickrow mono" onclick={() => d.pick(c)}>{c.name}</button></li>
              {/each}
            </ul>
          {:else}
            <span class="mut">{G.noSources}</span>
          {/if}
        </div>
      {/if}

      {#if d.source}
        <div class="row2" data-gt-genome-row>
          <div class="lbl">
            <label for="sc-gt-genome">{G.genome}</label>
            <select id="sc-gt-genome" name="gt-genome" class="field" data-sc="field" value={d.genome} onchange={pickGenome}>
              <option value="">{G.noGenome}</option>
              {#each d.genomeGroups as grp (grp.organism)}
                <optgroup label={grp.organism}>
                  {#each grp.genomes as g (g.id)}<option value={g.id}>{g.name}</option>{/each}
                </optgroup>
              {/each}
              <option value={ADD}>{G.addGenome}</option>
            </select>
            {#if d.suggestName}
              <button type="button" class="sugg" title={G.suggestTip} data-gt-suggest onclick={() => d.setGenome(d.suggest)}>{d.suggestName}</button>
            {/if}
          </div>
          <div class="lbl">
            <label for="sc-gt-release">{G.release}</label>
            <input id="sc-gt-release" name="gt-release" class="field" data-sc="field" type="text" list="sc-gt-releases" spellcheck="false" autocomplete="off" disabled={!d.genome} value={d.release} oninput={(e) => d.setRelease(e.currentTarget.value)} />
            <datalist id="sc-gt-releases">
              {#each d.releases as a (a.id)}<option value={a.release}></option>{/each}
            </datalist>
            <span class="mut">{G.releaseHint}</span>
          </div>
        </div>
      {/if}

      {#if d.reading}
        <div class="reading" role="status" data-gt-reading>
          <span class="mut">{d.reading}</span>
          <ProgressBar pct={d.readingPct} label={G.readingLabel} />
        </div>
      {/if}
      {#if d.error}<span class="err" role="alert" data-gt-error>{d.error}</span>{/if}

      {#if d.scan}
        <div class="row2">
          <label class="lbl">
            {G.feature}
            <select name="gt-feature" class="field" data-sc="field" value={d.feature} onchange={(e) => d.setFeature(e.currentTarget.value)}>
              {#each d.features as f (f.type)}<option value={f.type}>{G.featureOpt(f.type, f.count)}</option>{/each}
            </select>
          </label>
          <label class="lbl">
            {G.idFrom}
            <select name="gt-id" class="field" data-sc="field" value={d.idFrom} onchange={(e) => d.setIdFrom(e.currentTarget.value)}>
              {#each d.idChoices as a (a.key)}<option value={a.key}>{G.idOpt(a.key, a.sample)}</option>{/each}
            </select>
          </label>
        </div>
        {#if d.repeats}<span class="warn" role="status" data-gt-repeats>{d.repeats}</span>{/if}

        <div class="lbl" role="group" aria-label={G.columns}>
          {G.columns}
          <div class="cols" data-gt-columns>
            {#each d.columnChoices as a (a.key)}
              {#if a.key === DESCRIPTION && d.description}
                <label class="chk" data-gt-description><input type="checkbox" name="gt-col" value={a.key} checked={d.columns.includes(a.key)} onchange={() => d.toggleColumn(a.key)} />{G.colOpt(G.description, a.filled)}{#if a.source}<span class="src">{G.descFrom(a.source)}</span>{/if}</label>
              {:else}
                <label class="chk"><input type="checkbox" name="gt-col" value={a.key} checked={d.columns.includes(a.key)} onchange={() => d.toggleColumn(a.key)} />{G.colOpt(a.key, a.filled)}</label>
              {/if}
            {/each}
            <label class="chk" title={G.locationTip}><input type="checkbox" name="gt-location" checked={d.location} onchange={(e) => d.setLocation(e.currentTarget.checked)} />{G.location}</label>
          </div>
        </div>

        {#if d.preview}
          <div class="lbl">
            {G.preview}
            {#if d.preview.rows.length}
              <div class="pv" data-gt-preview>
                <table class:fit={d.preview.header.slice(1).includes(DESCRIPTION)}>
                  <thead><tr>{#each d.preview.header as h, i (i)}<th class:desc={i > 0 && h === DESCRIPTION}>{h}</th>{/each}</tr></thead>
                  <tbody>
                    {#each d.preview.rows as r, i (i)}<tr
                        >{#each r as c, j (j)}{#if j > 0 && d.preview.header[j] === DESCRIPTION}<td class="desc" title={c || undefined}><span class="clip">{c}</span></td>{:else}<td class:sc-num={j > 0 && isNumberText(c)}>{c}</td>{/if}{/each}</tr
                      >{/each}
                  </tbody>
                </table>
              </div>
              <span class="mut">{G.rows(d.preview.n_rows)}</span>
            {:else}
              <span class="mut">{G.noRows}</span>
            {/if}
          </div>
        {/if}

        <label class="lbl">
          {G.fileName}
          <input name="gt-name" class="field mono" data-sc="field" type="text" spellcheck="false" autocomplete="off" value={d.name} oninput={(e) => d.setName(e.currentTarget.value)} />
        </label>
        {#if d.nameError}<span class="err" role="alert">{d.nameError}</span>{/if}
      {/if}
    </div>
    {#if d.confirm}
      <div class="dfoot" role="alertdialog" aria-label={G.replaceConfirm(d.confirm.release)} data-gt-confirm>
        <span class="ask">{G.replaceConfirm(d.confirm.release)}</span>
        <button type="button" class="btn" data-sc="btn-secondary" data-gt-confirm-cancel onclick={() => d.cancelConfirm()}>{G.cancel}</button>
        <button type="button" class="btn" data-sc="btn-primary" data-gt-confirm-replace onclick={() => d.confirmReplace()}>{G.replace}</button>
      </div>
    {:else}
      <div class="dfoot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => d.close()}>{G.cancel}</button>
        <button type="button" class="btn" data-sc={d.canAttach ? 'btn-secondary' : 'btn-primary'} disabled={!d.canSave} onclick={() => void d.save(false)} data-gt-save>
          {#if d.busy === 'make' || d.busy === 'save'}<Icon name="loader-circle" size={16} spin />{/if}{G.save}
        </button>
        {#if d.canAttach}
          <button type="button" class="btn" data-sc="btn-primary" disabled={!d.canSave} onclick={() => void d.save(true)} data-gt-attach>{G.saveAttach}</button>
        {/if}
      </div>
    {/if}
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
    padding-top: 72px;
    box-sizing: border-box;
    background: var(--sc-scrim);
  }
  .dlg {
    width: 600px;
    max-width: calc(100% - 32px);
    max-height: calc(100% - 96px);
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
  .dhead {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-3) var(--sc-s-3) var(--sc-s-4);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .dhead h2 {
    flex: 1 1 auto;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
    line-height: var(--sc-lh-tight);
  }
  .icon-btn {
    width: 28px;
    height: 28px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .dbody {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding: var(--sc-s-4) var(--sc-s-4) 0;
    min-width: 0;
    min-height: 0;
    overflow-y: auto;
    scrollbar-gutter: stable;
  }
  .src {
    overflow-wrap: anywhere;
    color: var(--sc-ink-2);
  }
  .mono {
    font-family: var(--sc-font-mono);
  }
  .lbl {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .row2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--sc-s-3);
  }
  .field {
    min-width: 0;
    text-overflow: ellipsis;
  }
  .picks {
    margin: 0;
    padding: 0;
    list-style: none;
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
    max-height: 180px;
    overflow-y: auto;
    scrollbar-gutter: stable;
  }
  .pickrow {
    width: 100%;
    padding: 4px var(--sc-s-2);
    border: 0;
    background: transparent;
    color: var(--sc-ink);
    font-size: var(--sc-fs-sm);
    text-align: left;
    cursor: pointer;
  }
  .pickrow:hover {
    background: var(--sc-accent-soft);
  }
  .cols {
    display: flex;
    flex-wrap: wrap;
    gap: 2px var(--sc-s-3);
    font-weight: normal;
  }
  .chk {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink);
  }
  .pv {
    overflow-x: auto;
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
  }
  table {
    border-collapse: collapse;
    font-family: var(--sc-font-mono);
    font-size: 11px;
    font-weight: normal;
    color: var(--sc-ink);
  }
  th,
  td {
    max-width: 200px;
    padding: 2px 8px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: left;
  }
  th {
    color: var(--sc-muted);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  /* the Description column: the width the other columns leave (the table fills its box; the column's own width
     120 px, so it never widens the table), its text one line of at most 320 px, cut with an ellipsis */
  .fit {
    width: 100%;
  }
  .desc {
    width: 100%;
    min-width: 120px;
    max-width: 120px;
  }
  .clip {
    display: block;
    max-width: 320px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .src {
    color: var(--sc-muted);
  }
  .reading {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .mut {
    font-size: var(--sc-fs-sm);
    font-weight: normal;
    color: var(--sc-muted);
  }
  .warn {
    align-self: flex-start;
    margin-top: calc(-1 * var(--sc-s-2));
    padding: 2px var(--sc-s-2);
    border: 1px solid var(--sc-warn-line);
    border-radius: var(--sc-r-sm);
    background: var(--sc-warn-soft);
    font-size: var(--sc-fs-sm);
    color: var(--sc-warn-ink);
  }
  .err {
    font-size: var(--sc-fs-sm);
    color: var(--sc-danger-ink);
  }
  .sugg {
    align-self: flex-start;
    padding: 0 var(--sc-s-2);
    border: 1px dashed var(--sc-line);
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    cursor: pointer;
  }
  .sugg:hover {
    background: var(--sc-accent-soft);
  }
  .ask {
    flex: 1 1 auto;
    align-self: center;
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink);
  }
  .dfoot {
    display: flex;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-4);
  }
</style>
