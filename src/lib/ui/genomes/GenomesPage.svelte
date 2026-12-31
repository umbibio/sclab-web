<!-- The Genomes page, a reference library (layouts/genomes-library-mock.md; docs/contracts/genomes.md, "Reference
     library"): the library (Add genome, ⋯ Library actions: Import library… / Export library…; the empty state; one
     row per reference: Name with its muted summary, Genes, Gene sets, Used by; a click opens it), a reference (← Genomes,
     its name in place, ⋯ Genome actions: Duplicate / Export… / Delete; Components with Add genome ▾ and Add extra
     sequences…; Gene sets with New gene set, Import… ▾ and the tabs QC | Enrichment: a row opens its genes,
     GenesView.svelte, the pen edits a custom set; a component's Genes count opens its gene table), the confirms (Delete, Import
     library). Components: one row per genome, and one per extra sequence (its marker tag); Genes are the reference's (its
     gene table's rows). With a dataset open, a line under Components gives the share of its genes found in the
     reference, amber with the count of the others under 90% (sclab's assign_summary). The assistant and the dialogs: AddGenomeAssistant,
     GeneSetDialog, ExtraSequencesDialog, GafDialog. Built-in species are not listed here, only suggested in the
     assistant. State: state/genomesPage.svelte.ts. -->
<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { collectionRule, componentView, groupTitle, isCollection, refGenes, refSummary, REF_TEXT as T, setRule, setsOf, datasetLine } from '../../references';
  import { genomesPage as pg } from '../../state/genomesPage.svelte';
  import { library } from '../../state/references.svelte';
  import Icon from '../Icon.svelte';
  import AddGenomeAssistant from './AddGenomeAssistant.svelte';
  import ExtraSequencesDialog from './ExtraSequencesDialog.svelte';
  import GafDialog from './GafDialog.svelte';
  import GeneSetDialog from './GeneSetDialog.svelte';
  import GenesView from './GenesView.svelte';

  let importInput = $state<HTMLInputElement>();
  let listInput = $state<HTMLInputElement>();

  onMount(() => {
    void pg.open();
  });

  const rows = $derived(pg.rows);
  const ref = $derived(pg.view === 'ref' ? pg.ref : null);
  const reg = $derived(pg.reg);
  const others = $derived(ref ? library.refs.filter((r) => r.id !== ref.id) : []);
  /** the genes view over the reference page (a set, a term, a component's genes, a collection's terms) */
  const level = $derived(ref && pg.level?.alive ? pg.level : null);
  $effect(() => {
    if (pg.level && !pg.level.alive) untrack(() => pg.dropGone());
  });
  /** the reference page's scroll, back where it was after the genes view */
  let rbody = $state<HTMLElement>();
  $effect(() => {
    if (rbody) rbody.scrollTop = untrack(() => pg.refScroll);
  });

  function pick(input: HTMLInputElement | undefined, then: (f: File) => void) {
    const f = input?.files?.[0];
    if (input) input.value = '';
    if (f) then(f);
  }
  function esc(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    if (!pg.escape()) return;
    e.preventDefault();
    e.stopPropagation();
  }
  function rowKey(e: KeyboardEvent, id: string) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pg.openRef(id);
    }
  }
  function setKey(e: KeyboardEvent, id: string) {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pg.openSet(id);
    }
  }
</script>

<svelte:window onkeydowncapture={esc} />

<div class="root" data-genomes-page>
  {#if level}
    {#key level}<GenesView v={level} />{/key}
  {:else if ref}
    {@const genes = refGenes(reg, ref, library.doc.tables)}
    {@const sum = library.summary(ref)}
    {@const line = sum?.rows ? datasetLine(sum.dataset, sum.rows) : null}
    {@const used = pg.usedBy(ref)}
    <header class="rhead" data-reference-page>
      <button type="button" class="link" data-sc="link" data-ref-back onclick={() => pg.backToLib()}>{T.backToLib}</button>
      <div class="titlerow">
        <input class="field namefield" data-sc="field" type="text" name="reference-name" aria-label={T.name} spellcheck="false" autocomplete="off" value={ref.name} title={ref.name} onchange={(e) => pg.rename(e.currentTarget.value)} />
        <span class="rel">
          <button type="button" class="btn btn-sm more" data-sc="btn-secondary" aria-label={T.genomeActions} title={T.genomeActions} aria-haspopup="menu" aria-expanded={pg.menu === 'ref'} data-ref-menu onclick={() => pg.toggleMenu('ref')}><Icon name="ellipsis" size={14} /></button>
          {#if pg.menu === 'ref'}
            <div class="menu left" role="menu" aria-label={T.genomeActions}>
              <button type="button" role="menuitem" data-ref-duplicate onclick={() => pg.duplicate()}>{T.duplicate}</button>
              <button type="button" role="menuitem" data-ref-export onclick={() => pg.exportRef()}>{T.export}</button>
              <span class="sep" role="separator"></span>
              <button type="button" role="menuitem" class="danger" data-ref-delete onclick={() => pg.askDelete()}>{T.delete}</button>
            </div>
          {/if}
        </span>
      </div>
      <span class="mut" data-ref-line>{T.refLine(genes, used)}</span>
    </header>
    <div class="rbody" bind:this={rbody} onscroll={(e) => (pg.refScroll = e.currentTarget.scrollTop)}>
      <section class="sec" aria-labelledby="gn-components">
        <h2 id="gn-components">{T.components}</h2>
        <div role="table" aria-label={T.components} class="tbl comps" data-ref-components>
          <div role="row" class="tr th">
            <span role="columnheader">{T.colSpecies}</span>
            <span role="columnheader">{T.colStrain}</span>
            <span role="columnheader">{T.colAssembly}</span>
            <span role="columnheader">{T.colRelease}</span>
            <span role="columnheader" class="num">{T.colGenes}</span>
            <span role="columnheader">{T.colIds}</span>
          </div>
          {#each ref.components as c (c.genome)}
            {@const v = componentView(reg, c)}
            {@const info = v.table ? library.doc.tables[v.table] : null}
            <div role="row" class="tr" data-ref-component={c.genome}>
              <span role="cell">{v.species || v.assembly}</span>
              <span role="cell" class:mut={!v.strain}>{v.strain || T.dash}</span>
              <span role="cell">{v.assembly}</span>
              <span role="cell" class:mut={!v.release}>{v.release || T.dash}</span>
              <span role="cell" class="num" data-ref-genes
                >{#if info && v.table}<button type="button" class="link num-link" data-sc="link" aria-label={T.showGenes(info.genes, v.tag)} data-ref-genes-link={c.genome} onclick={() => pg.openComponent(c.genome)}>{info.genes.toLocaleString('en-US')}</button>{:else}{T.dash}{/if}</span
              >
              <span role="cell" class="mono sm">{info?.example ? `${info.example.replace(/\.\d+$/, '').replace(/\d+$/, '')}…` : T.dash}</span>
            </div>
          {/each}
          {#each ref.extras as x (x.id)}
            {@const f = library.doc.extra_files[x.id]}
            {#each x.genes as g (g)}
              <div role="row" class="tr" data-ref-extra={x.id} data-ref-seq={g}>
                <span role="cell"><span class="mono sm">{g}</span>{#if x.flag}<span class="tag" data-ref-marker>{T.marker}</span>{/if}</span>
                <span role="cell" class="mut">{T.dash}</span>
                <span role="cell" class="mut mono sm">{f?.fasta ?? T.dash}</span>
                <span role="cell" class="mut">{T.dash}</span>
                <span role="cell" class="num" data-ref-genes>1</span>
                <span role="cell" class="mono sm">{g}</span>
              </div>
            {/each}
          {/each}
        </div>
        {#if line}
          <p class={line.warn ? 'warn sumline' : 'mut sumline'} data-ref-dataset>{line.text}</p>
        {:else if sum?.error}
          <p class="mut sumline" data-ref-summary-error>{sum.error}</p>
        {/if}
        <div class="foot-row">
          <span class="rel">
            <button type="button" class="btn btn-sm" data-sc="btn-secondary" aria-haspopup="menu" aria-expanded={pg.menu === 'add'} data-ref-add onclick={() => pg.toggleMenu('add')}>{T.addGenome}<Icon name="chevron-down" size={12} /></button>
            {#if pg.menu === 'add'}
              <div class="menu left wide" role="menu" aria-label={T.addGenome} data-ref-add-menu>
                <button type="button" role="menuitem" data-ref-add-new onclick={() => pg.openWizard('ref')}>{T.newGenome}</button>
                {#if others.length}
                  <span class="sep" role="separator"></span>
                  <span class="mhead" role="presentation">{T.fromLibrary}</span>
                  {#each others as o (o.id)}
                    <button type="button" role="menuitem" class="two" data-ref-add-lib={o.id} onclick={() => pg.addFromLibrary(o.id)}><span>{o.name}</span><span class="mut">{refSummary(reg, o)}</span></button>
                  {/each}
                {/if}
              </div>
            {/if}
          </span>
          <button type="button" class="btn btn-sm" data-sc="btn-secondary" data-ref-extra-open onclick={() => pg.openExtra()}>{T.addExtra}</button>
        </div>
      </section>

      <section class="sec" aria-labelledby="gn-sets">
        <div class="sethead">
          <h2 id="gn-sets">{T.geneSets}</h2>
          <span class="grow"></span>
          <button type="button" class="btn btn-sm" data-sc="btn-secondary" data-sets-new onclick={() => pg.newSet()}>{T.newSet}</button>
          <span class="rel">
            <button type="button" class="btn btn-sm" data-sc="btn-secondary" aria-haspopup="menu" aria-expanded={pg.menu === 'imp'} data-sets-import onclick={() => pg.toggleMenu('imp')}>{T.importSets}<Icon name="chevron-down" size={12} /></button>
            {#if pg.menu === 'imp'}
              <div class="menu right" role="menu" aria-label={T.importSetsLabel} data-sets-import-menu>
                <button type="button" role="menuitem" data-sets-gaf onclick={() => pg.openGaf()}>{T.gafFile}</button>
                <button type="button" role="menuitem" data-sets-text onclick={() => pg.newSet()}>{T.listText}</button>
                <button type="button" role="menuitem" data-sets-file onclick={() => listInput?.click()}>{T.listFile}</button>
              </div>
            {/if}
            <input bind:this={listInput} class="hidden" type="file" name="gene-list-file" accept=".txt,.csv,.tsv,.list,text/plain" onchange={() => pick(listInput, (f) => void pg.pickListFile(f))} />
          </span>
        </div>
        <div class="tabs" role="tablist" aria-label={T.geneSets}>
          {#each ['qc', 'enrichment'] as const as t (t)}
            <button type="button" role="tab" class="tab" data-sc="tab" aria-selected={pg.tab === t} data-sets-tab={t} onclick={() => (pg.tab = t)}>{T.tabs[t]}</button>
          {/each}
        </div>
        {#if pg.tab === 'qc'}<p class="mut hint" data-sets-hint>{T.qcHint}</p>{/if}
        {#each ref.components as c (c.genome)}
          {@const v = componentView(reg, c)}
          {@const items = setsOf(library.sets, c.genome, pg.tab)}
          <div role="group" aria-label={groupTitle(v)} class="grp" data-sets-group={c.genome}>
            <h3>{groupTitle(v)}</h3>
            {#if !items.length}
              <p class="mut none">{pg.tab === 'qc' ? T.noQc : T.noEnrichment}</p>
            {:else}
              <div role="table" aria-label={groupTitle(v)} class="tbl sets">
                {#each items as s (s.id)}
                  <!-- a click, Enter or Space opens the set's genes (a collection's terms); the pen edits a custom set -->
                  {#if isCollection(s) || s.source.kind !== 'custom'}
                    <div role="row" class="tr click" data-sc="row" tabindex="0" aria-label={s.name} data-set={s.id} onclick={() => pg.openSet(s.id)} onkeydown={(e) => setKey(e, s.id)}>
                      <span role="cell" class="nm">{s.name}</span>
                      <span role="cell" class="mut sm">{isCollection(s) ? collectionRule(s) : setRule(s.genes)}</span>
                      <span role="cell" class="num">{isCollection(s) ? T.terms(s.sets.length) : T.genes(s.genes.length)}</span>
                      <span role="cell"></span>
                    </div>
                  {:else}
                    <div role="row" class="tr click" data-sc="row" tabindex="0" aria-label={s.name} data-set={s.id} onclick={() => pg.openSet(s.id)} onkeydown={(e) => setKey(e, s.id)}>
                      <span role="cell" class="nm">{s.name}</span>
                      <span role="cell" class="mut sm">{setRule(library.rule(s.id))}</span>
                      <span role="cell" class="num">{T.genes(s.genes.length)}</span>
                      <span role="cell" class="end"><button type="button" class="icon-btn" data-sc="btn-icon" aria-label={T.edit(s.name)} title={T.edit(s.name)} data-set-edit={s.id} onclick={(e) => (e.stopPropagation(), pg.editSet(s.id))}><Icon name="pen" size={14} /></button></span>
                    </div>
                  {/if}
                {/each}
              </div>
            {/if}
          </div>
        {/each}
      </section>
    </div>
  {:else}
    <header class="head">
      <h1>{T.title}</h1>
      {#if rows.length}
        <div class="acts rel">
          <button type="button" class="btn btn-sm" data-sc="btn-primary" data-genomes-add onclick={() => pg.openWizard('lib')}>{T.addGenome}</button>
          <button type="button" class="btn btn-sm more" data-sc="btn-secondary" aria-label={T.libraryActions} title={T.libraryActions} aria-haspopup="menu" aria-expanded={pg.menu === 'lib'} data-genomes-menu onclick={() => pg.toggleMenu('lib')}><Icon name="ellipsis" size={14} /></button>
          {#if pg.menu === 'lib'}
            <div class="menu right" role="menu" aria-label={T.libraryActions} data-genomes-menu-items>
              <button type="button" role="menuitem" data-genomes-import onclick={() => importInput?.click()}>{T.importLibrary}</button>
              <button type="button" role="menuitem" data-genomes-export onclick={() => pg.exportLib()}>{T.exportLibrary}</button>
            </div>
          {/if}
        </div>
      {/if}
    </header>
    {#if !rows.length}
      <div class="empty" role="status" data-genomes-empty>
        <h2>{T.emptyTitle}</h2>
        <p class="mut">{T.emptyText}</p>
        <div class="acts">
          <button type="button" class="btn" data-sc="btn-primary" data-genomes-add onclick={() => pg.openWizard('lib')}>{T.addGenome}</button>
          <button type="button" class="btn" data-sc="btn-secondary" data-genomes-import onclick={() => importInput?.click()}>{T.importLibrary}</button>
        </div>
      </div>
    {:else}
      <div class="scroll">
        <div role="table" aria-label={T.title} class="tbl lib" data-genomes-table>
          <div role="row" class="tr th">
            <span role="columnheader">{T.colName}</span>
            <span role="columnheader" class="num">{T.colGenes}</span>
            <span role="columnheader" class="num">{T.colSets}</span>
            <span role="columnheader">{T.colUsed}</span>
          </div>
          {#each rows as r (r.id)}
            <div role="row" class="tr click" data-sc="row" tabindex="0" aria-label={r.name} data-genomes-row={r.id} onclick={() => pg.openRef(r.id)} onkeydown={(e) => rowKey(e, r.id)}>
              <span role="cell" class="namecell"><span class="nm" title={r.name}>{r.name}</span><span class="mut sm" title={r.summary}>{r.summary}</span></span>
              <span role="cell" class="num">{r.genes}</span>
              <span role="cell" class="num">{r.sets}</span>
              <span role="cell" class:mut={r.unused}>{r.used}</span>
            </div>
          {/each}
        </div>
      </div>
    {/if}
  {/if}
  <input bind:this={importInput} class="hidden" type="file" name="genomes-import" accept=".json,application/json" onchange={() => pick(importInput, (f) => void pg.pickImport(f))} />
</div>

{#if pg.wiz}<AddGenomeAssistant w={pg.wiz} />{/if}
{#if pg.gs}<GeneSetDialog d={pg.gs} />{/if}
{#if pg.ex}<ExtraSequencesDialog d={pg.ex} />{/if}
{#if pg.gafd}<GafDialog d={pg.gafd} />{/if}

{#if pg.confirm && ref}
  {@const used = pg.usedBy(ref)}
  <div class="scrim">
    <div class="dlg" role="alertdialog" aria-modal="true" aria-labelledby="gn-cf-title" data-genomes-confirm>
      <div class="dhead"><h2 id="gn-cf-title">{T.deleteAsk(ref.name)}</h2><button type="button" class="icon-btn" data-sc="btn-icon" aria-label={T.close} title={T.close} onclick={() => (pg.confirm = false)}><Icon name="x" size={16} /></button></div>
      <div class="dbody"><p>{T.deleteUsed(used)}</p></div>
      <div class="dfoot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (pg.confirm = false)}>{T.cancel}</button>
        <button type="button" class="btn" data-sc="btn-danger" data-genomes-confirm-delete onclick={() => pg.doDelete()}>{T.delete}</button>
      </div>
    </div>
  </div>
{/if}

{#if pg.importing}
  {@const im = pg.importing}
  <div class="scrim">
    <div class="dlg" role="alertdialog" aria-modal="true" aria-labelledby="gn-im-title" data-genomes-import-ask>
      <div class="dhead"><h2 id="gn-im-title">{T.importAsk(im.refs.length)}</h2><button type="button" class="icon-btn" data-sc="btn-icon" aria-label={T.close} title={T.close} onclick={() => (pg.importing = null)}><Icon name="x" size={16} /></button></div>
      <div class="dbody"><p>{im.dups.length ? T.alreadyIn(im.dups.length) : T.fromFile(im.file)}</p></div>
      <div class="dfoot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (pg.importing = null)}>{T.cancel}</button>
        {#if im.dups.length}
          <button type="button" class="btn" data-sc="btn-secondary" data-import-replace onclick={() => void pg.doImport('replace')}>{T.replace}</button>
          <button type="button" class="btn" data-sc="btn-primary" data-import-skip onclick={() => void pg.doImport('skip')}>{T.skipDuplicates}</button>
        {:else}
          <button type="button" class="btn" data-sc="btn-primary" data-import-go onclick={() => void pg.doImport('skip')}>{T.import}</button>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .root {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
  }
  .head {
    flex: 0 0 auto;
    box-sizing: border-box;
    height: 52px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sc-s-4);
    padding: 0 20px;
    border-bottom: 1px solid var(--sc-line-soft);
  }
  h1 {
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
  }
  h2 {
    margin: 0;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
  }
  h3 {
    margin: var(--sc-s-2) 0 0;
    padding: 0 var(--sc-s-3) var(--sc-s-1);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-semibold);
    color: var(--sc-ink-2);
    border-bottom: 1px solid var(--sc-line);
  }
  p {
    margin: 0;
  }
  .mut {
    color: var(--sc-muted);
  }
  .sm {
    font-size: var(--sc-fs-sm);
  }
  .mono {
    font-family: var(--sc-font-mono, monospace);
  }
  .rel {
    position: relative;
    display: inline-flex;
  }
  .acts {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .hidden {
    display: none;
  }
  .grow {
    flex: 1 1 auto;
  }
  .btn-sm {
    font-size: var(--sc-fs-sm);
  }
  .more {
    width: var(--sc-h-sm);
    padding: 0;
  }
  .link {
    align-self: flex-start;
    min-height: 24px;
    padding: 0 var(--sc-s-1);
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font: inherit;
    font-size: var(--sc-fs-sm);
    cursor: pointer;
  }
  .menu {
    position: absolute;
    top: calc(100% + 4px);
    z-index: 30;
    display: flex;
    flex-direction: column;
    min-width: 200px;
    padding: var(--sc-s-1);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
  }
  .menu.right {
    right: 0;
  }
  .menu.left {
    left: 0;
  }
  .menu.wide {
    min-width: 280px;
  }
  .menu button {
    min-height: 32px;
    padding: 0 var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
  }
  .menu button.two {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    min-height: 44px;
    padding: var(--sc-s-1) var(--sc-s-2);
  }
  .menu button.two .mut {
    font-size: var(--sc-fs-sm);
  }
  .menu button:hover:not(:disabled) {
    background: var(--sc-surface-2);
  }
  .menu button:disabled {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .menu .danger {
    color: var(--sc-danger);
  }
  .mhead {
    padding: var(--sc-s-1) var(--sc-s-2);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .sep {
    display: block;
    height: 1px;
    margin: var(--sc-s-1) 0;
    background: var(--sc-line-soft);
  }
  .empty {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--sc-s-2);
    padding: 40px 20px 80px;
    text-align: center;
  }
  .empty h2 {
    font-size: var(--sc-fs-lg);
  }
  .empty p {
    max-width: 420px;
  }
  .empty .acts {
    margin-top: var(--sc-s-2);
  }
  .scroll {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: 0 var(--sc-s-2);
  }
  .tbl {
    display: flex;
    flex-direction: column;
  }
  .tr {
    display: grid;
    align-items: center;
    box-sizing: border-box;
    min-height: 36px;
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .tr > span {
    min-width: 0;
    padding: 0 var(--sc-s-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .th {
    min-height: 32px;
    border-bottom-color: var(--sc-line);
  }
  .th > span {
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
  }
  .lib .tr {
    grid-template-columns: minmax(360px, 1fr) 120px 120px 160px;
  }
  .lib .tr:not(.th) {
    min-height: 56px;
  }
  .lib .th {
    position: sticky;
    top: 0;
    z-index: 2;
    min-height: 36px;
    background: var(--sc-surface);
  }
  .click {
    cursor: pointer;
  }
  .click:hover {
    background: var(--sc-surface-2);
  }
  .namecell {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 2px;
  }
  .namecell .nm,
  .namecell .mut {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .nm {
    font-weight: var(--sc-fw-medium);
  }
  .num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .num-link {
    min-height: 0;
    padding: 0;
    color: var(--sc-link);
    font-size: inherit;
  }
  .rhead {
    flex: 0 0 auto;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    padding: var(--sc-s-3) 20px;
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .rhead > .mut {
    font-size: var(--sc-fs-sm);
  }
  .titlerow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    align-self: stretch;
  }
  .namefield {
    width: 420px;
    max-width: 100%;
    height: 36px;
    margin-left: calc(-1 * var(--sc-s-2));
    border-color: transparent;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
  }
  .rbody {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-4) 20px 48px;
    display: flex;
    flex-direction: column;
    gap: 28px;
  }
  .sec {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    max-width: 1000px;
  }
  .comps .tr {
    grid-template-columns: minmax(160px, 1.3fr) minmax(90px, 0.8fr) minmax(110px, 0.9fr) minmax(110px, 0.9fr) 96px minmax(110px, 1fr);
  }
  .tag {
    display: inline-block;
    margin-left: var(--sc-s-2);
    padding: 0 6px;
    border: 1px solid var(--sc-line);
    border-radius: 3px;
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    line-height: 18px;
    vertical-align: middle;
  }
  .foot-row,
  .sethead {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .foot-row {
    padding-top: var(--sc-s-1);
  }
  .sumline {
    margin: var(--sc-s-1) 0 0;
    font-size: var(--sc-fs-sm);
  }
  .warn {
    color: var(--sc-warn-ink);
  }
  .tabs {
    display: flex;
    gap: var(--sc-s-1);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .tab {
    margin-bottom: -1px;
    padding: 6px var(--sc-s-3);
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: var(--sc-muted);
    font: inherit;
    font-size: var(--sc-fs-sm);
    cursor: pointer;
  }
  .tab[aria-selected='true'] {
    border-bottom-color: var(--sc-accent);
    color: var(--sc-ink);
    font-weight: var(--sc-fw-semibold);
  }
  .hint {
    font-size: var(--sc-fs-sm);
  }
  .grp {
    display: flex;
    flex-direction: column;
  }
  .none {
    padding: var(--sc-s-2) var(--sc-s-3);
    font-size: var(--sc-fs-sm);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .sets .tr {
    grid-template-columns: minmax(180px, 1fr) minmax(220px, 1.6fr) 120px 44px;
  }
  .end {
    display: flex;
    justify-content: flex-end;
  }
  .end .icon-btn {
    width: 28px;
    height: 28px;
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 72px;
    box-sizing: border-box;
    background: var(--sc-scrim);
  }
  .dlg {
    width: 440px;
    max-width: calc(100vw - 32px);
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xl);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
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
    font-size: var(--sc-fs-lg);
  }
  .dbody {
    padding: var(--sc-s-4);
    color: var(--sc-ink-2);
  }
  .dfoot {
    display: flex;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
  }
</style>
