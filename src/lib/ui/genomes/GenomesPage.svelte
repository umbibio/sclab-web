<!-- The Genomes page (docs/contracts/genomes.md): the title and the muted line "Saved in this browser" ("… and on the
     server" with a kernel), Add ▾ (Organism, Genome, Annotation release, From a GFF/GTF…, a divider, Import…,
     Export…); two panes: the tree organism › genome (with its strain) › annotation release (320 px; Filter, chips All · Mine · Built-in;
     built-ins tagged "Built-in", Mine first) and the selected entry's details (built-ins read-only with Duplicate to
     edit; Mine editable in place, saved on blur, with Delete; the context buttons Add genome / Add annotation release).
     Dialogs: Delete's ask (its usage), Export, Import's preview with its conflicts, From a GFF/GTF. State:
     state/genomesPage.svelte.ts. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { GENOMES_TEXT as T, ORIGIN, type Chip, type Section } from '../../genomes';
  import { genomeStore } from '../../state/genomes.svelte';
  import { genomesPage as pg } from '../../state/genomesPage.svelte';
  import { firstTerm } from '../../glossary';
  import { glossaryHover } from '../../state/glossary.svelte';
  import Icon from '../Icon.svelte';
  import GenomeFields from './GenomeFields.svelte';

  let gffInput = $state<HTMLInputElement>();
  let importInput = $state<HTMLInputElement>();

  onMount(() => {
    void pg.open();
  });

  const rows = $derived(pg.rows);
  const sel = $derived(pg.entry);
  const d = $derived(pg.draft);
  const CHIPS: Chip[] = ['all', 'mine', 'builtin'];
  const kindName = (s: Section) => (s === 'organisms' ? T.kindOrganism : s === 'genomes' ? T.kindGenome : T.kindAnnotation);

  function pick(input: HTMLInputElement | undefined, then: (f: File) => void) {
    const f = input?.files?.[0];
    if (input) input.value = '';
    if (f) then(f);
  }
  function esc(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    if (pg.addOpen) pg.addOpen = false;
    else if (pg.confirm) pg.confirm = null;
    else if (pg.exportOpen) pg.exportOpen = false;
    else if (pg.importing) pg.importing = null;
    else if (pg.gff) pg.gff = null;
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
</script>

<svelte:window onkeydowncapture={esc} />

<div class="root" data-genomes-page>
  <header class="head">
    <div class="tl">
      <h1>{T.title}</h1>
      <span class="mut" data-genomes-saved>{genomeStore.savedLine}</span>
    </div>
    <div class="rel">
      <button type="button" class="btn btn-sm" data-sc="btn-primary" aria-haspopup="menu" aria-expanded={pg.addOpen} data-genomes-add onclick={() => (pg.addOpen = !pg.addOpen)}>
        {T.add}<Icon name="chevron-down" size={12} />
      </button>
      {#if pg.addOpen}
        <div class="menu right" role="menu" aria-label={T.add} data-genomes-add-menu>
          <button type="button" role="menuitem" onclick={() => pg.startNew('organisms')}>{T.addOrganism}</button>
          <button type="button" role="menuitem" onclick={() => pg.startNew('genomes')}>{T.addGenome}</button>
          <button type="button" role="menuitem" onclick={() => pg.startNew('annotations')}>{T.addAnnotation}</button>
          <button type="button" role="menuitem" onclick={() => gffInput?.click()}>{T.fromGff}</button>
          <span class="sep" role="separator"></span>
          <button type="button" role="menuitem" onclick={() => importInput?.click()}>{T.import}</button>
          <button type="button" role="menuitem" onclick={() => ((pg.addOpen = false), (pg.exportOpen = true))}>{T.export}</button>
        </div>
      {/if}
      <input bind:this={gffInput} class="hidden" type="file" name="genomes-gff" accept=".gff,.gff3,.gtf,.gz" onchange={() => pick(gffInput, (f) => void pg.pickGff(f))} />
      <input bind:this={importInput} class="hidden" type="file" name="genomes-import" accept=".json,application/json" onchange={() => pick(importInput, (f) => void pg.pickImport(f))} />
    </div>
  </header>

  <div class="body">
    <nav class="tree" aria-label={T.title}>
      <div class="tools">
        <input class="field" data-sc="field" name="genomes-filter" type="search" placeholder={T.filter} aria-label={T.filter} spellcheck="false" autocomplete="off" value={pg.filter} oninput={(e) => pg.setFilter(e.currentTarget.value)} />
        <div class="chips" role="radiogroup" aria-label={T.filter}>
          {#each CHIPS as c, i (c)}
            {#if i > 0}<span class="dot" aria-hidden="true">·</span>{/if}
            <button type="button" class="chip" role="radio" aria-checked={pg.chip === c} data-genomes-chip={c} onclick={() => pg.setChip(c)}>{T.chips[c]}</button>
          {/each}
        </div>
      </div>
      {#if pg.emptyMine}
        <p class="empty mut" role="status" data-genomes-empty>{T.emptyMine}</p>
      {:else if !rows.length}
        <p class="empty mut" role="status" data-genomes-nomatch>{T.noMatch}</p>
      {:else}
        <ul role="tree" aria-label={T.title} data-genomes-tree>
          {#each rows as r (r.section + r.id)}
            <li role="treeitem" aria-level={r.depth + 1} aria-selected={pg.selected === r.id} class="d{r.depth}">
              <button type="button" class="node" class:on={pg.selected === r.id} data-genomes-node={r.id} data-section={r.section} onclick={() => pg.select(r.id)}>
                <span class="nm">{r.name}</span>{#if r.strain}<span class="st" data-genomes-strain>{r.strain}</span>{/if}
                {#if r.builtin}<span class="bi" data-genomes-builtin>{T.builtin}</span>{/if}
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </nav>

    <section class="details" aria-label={d ? kindName(d.section) : T.selectHint} data-genomes-details>
      {#if d}
        {@const builtin = !!sel && sel.entry[ORIGIN] === 'preset'}
        <div class="dhead">
          <span class="kind mut">{kindName(d.section)}</span>
          {#if builtin}<span class="bi">{T.builtin}</span>{/if}
        </div>
        {#if pg.replaces}<p class="mut" data-genomes-replaces>{pg.replaces}</p>{/if}
        <GenomeFields {d} readonly={builtin} onsave={() => void pg.commit()} />
        <div class="acts" data-genomes-actions>
          {#if sel && sel.section === 'organisms'}<button type="button" class="btn btn-sm" data-sc="btn-ghost" data-genomes-ctx="genome" onclick={() => pg.startNew('genomes', sel.entry.id)}>{T.ctxAddGenome}</button>{/if}
          {#if sel && sel.section === 'genomes'}<button type="button" class="btn btn-sm" data-sc="btn-ghost" data-genomes-ctx="annotation" onclick={() => pg.startNew('annotations', sel.entry.id)}>{T.ctxAddAnnotation}</button>{/if}
          {#if builtin}
            <button type="button" class="btn btn-sm" data-sc="btn-secondary" data-genomes-duplicate onclick={() => void pg.duplicate()}>{T.duplicate}</button>
          {:else if sel}
            <button type="button" class="btn btn-sm danger" data-sc="btn-ghost" data-genomes-delete onclick={() => pg.askDelete()}>{T.delete}</button>
          {/if}
        </div>
      {:else}
        <p class="mut" data-genomes-none>{T.selectHint}</p>
      {/if}
    </section>
  </div>
</div>

{#if pg.confirm}
  <div class="scrim">
    <div class="dlg" role="alertdialog" aria-modal="true" aria-label={pg.confirm.text} data-genomes-confirm>
      <p>{pg.confirm.text}</p>
      <div class="foot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (pg.confirm = null)}>{T.cancel}</button>
        <button type="button" class="btn danger" data-sc="btn-primary" data-genomes-confirm-delete onclick={() => void pg.doDelete()}>{T.delete}</button>
      </div>
    </div>
  </div>
{/if}

{#if pg.exportOpen}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-genomes-export" data-genomes-export>
      <h2 id="sc-genomes-export">{T.exportTitle}</h2>
      <label class="check"><input type="checkbox" name="genomes-only-mine" bind:checked={pg.onlyMine} />{T.onlyMine}</label>
      <span class="mono">{T.fileName}</span>
      <span class="mut">{T.noLinks}</span>
      <div class="foot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (pg.exportOpen = false)}>{T.cancel}</button>
        <button type="button" class="btn" data-sc="btn-primary" data-genomes-export-go onclick={() => pg.doExport()}>{T.exportBtn}</button>
      </div>
    </div>
  </div>
{/if}

{#if pg.importing}
  {@const im = pg.importing}
  <div class="scrim">
    <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="sc-genomes-import" data-genomes-import>
      <h2 id="sc-genomes-import">{T.importTitle} <span class="mono mut">{im.file}</span></h2>
      <p data-genomes-import-preview>{T.preview(im.plan.counts)}</p>
      {#if im.plan.errors.length}<p class="err" data-genomes-import-errors>{T.skipped(new Set(im.plan.errors.map((e) => e.id)).size)} · {im.plan.errors[0].message}</p>{/if}
      {#if im.plan.conflicts.length}
        <ul class="conf" data-genomes-conflicts>
          {#each im.plan.conflicts as c (c.section + c.id)}
            <li>
              <span class="nm">{c.name}</span>
              <span class="seg" role="radiogroup" aria-label={c.name}>
                <button type="button" role="radio" aria-checked={!pg.replace.has(c.id)} onclick={() => pg.setReplace(c.id, false)}>{T.keepMine}</button>
                <span class="mut">|</span>
                <button type="button" role="radio" aria-checked={pg.replace.has(c.id)} onclick={() => pg.setReplace(c.id, true)}>{T.replace}</button>
              </span>
            </li>
          {/each}
        </ul>
      {/if}
      <div class="foot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (pg.importing = null)}>{T.cancel}</button>
        <button type="button" class="btn" data-sc="btn-primary" data-genomes-import-go onclick={() => void pg.doImport()}>{T.importBtn}</button>
      </div>
    </div>
  </div>
{/if}

{#if pg.gff}
  {@const g = pg.gff}
  {@const reg = genomeStore.reg}
  <div class="scrim">
    <div class="dlg wide" role="dialog" aria-modal="true" aria-labelledby="sc-genomes-gff" data-genomes-gff>
      <h2 id="sc-genomes-gff">{T.gffTitle} <span class="mono mut">{g.file}</span></h2>
      {#if g.line}<p class="mut" data-genomes-gff-line>{g.line}</p>{/if}
      <fieldset data-gff-block="organism">
        <legend>{T.kindOrganism}</legend>
        <select class="field" data-sc="field" name="gff-organism" aria-label={T.kindOrganism} value={g.org} onchange={(e) => pg.setGffOrg(e.currentTarget.value)}>
          <option value="new">{T.newEntry}</option>
          {#each reg.organisms as o (o.id)}<option value={o.id}>{o.name}</option>{/each}
        </select>
        {#if g.org === 'new'}
          <input class="field" data-sc="field" name="gff-organism-name" aria-label={T.name} placeholder={T.name} bind:value={g.orgName} />
          <input class="field mono" data-sc="field" name="gff-organism-taxon" aria-label={T.taxon} placeholder={T.taxon} bind:value={g.orgTaxon} />
        {/if}
      </fieldset>
      <fieldset data-gff-block="genome">
        <legend>{T.kindGenome}</legend>
        <select class="field" data-sc="field" name="gff-genome" aria-label={T.kindGenome} bind:value={g.genome}>
          <option value="new">{T.newEntry}</option>
          {#each reg.genomes.filter((x) => x.organism === g.org) as x (x.id)}<option value={x.id}>{x.name}</option>{/each}
        </select>
        {#if g.genome === 'new'}
          <input class="field" data-sc="field" name="gff-genome-name" aria-label={T.name} placeholder={T.name} bind:value={g.genomeName} />
          <input class="field mono" data-sc="field" name="gff-genome-prefix" aria-label={T.colStarts} placeholder={T.colStarts} bind:value={g.prefix} />
        {/if}
      </fieldset>
      <fieldset data-gff-block="annotation">
        <legend use:glossaryHover={firstTerm(T.kindAnnotation)}>{T.kindAnnotation}</legend>
        <select class="field" data-sc="field" name="gff-release" aria-label={T.kindAnnotation} bind:value={g.release}>
          <option value="new">{T.newEntry}</option>
          {#each reg.annotations.filter((a) => a.genome === g.genome) as a (a.id)}<option value={a.id}>{a.release}</option>{/each}
        </select>
        {#if g.release === 'new'}
          <input class="field" data-sc="field" name="gff-release-name" aria-label={T.release} placeholder={T.release} bind:value={g.releaseName} />
          <input class="field" data-sc="field" name="gff-release-source" aria-label={T.source} placeholder={T.source} bind:value={g.releaseSource} />
        {/if}
      </fieldset>
      <div class="foot">
        <button type="button" class="btn" data-sc="btn-secondary" onclick={() => (pg.gff = null)}>{T.cancel}</button>
        <button
          type="button"
          class="btn"
          data-sc="btn-primary"
          data-genomes-gff-add
          disabled={pg.gffBusy || (g.org === 'new' && !g.orgName.trim()) || (g.genome === 'new' && !g.genomeName.trim())}
          onclick={() => void pg.addGff()}>{T.addBtn}</button
        >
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
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sc-s-4);
    padding: var(--sc-s-4) var(--sc-s-5) var(--sc-s-3);
    border-bottom: 1px solid var(--sc-line-soft);
  }
  .tl {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-3);
  }
  h1 {
    margin: 0;
    font-size: var(--sc-fs-lg, 16px);
    font-weight: var(--sc-fw-semibold, 600);
  }
  h2 {
    margin: 0;
    font-size: var(--sc-fs-lg);
  }
  .mut {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .mono {
    font-family: var(--sc-font-mono, monospace);
  }
  .err {
    color: var(--sc-danger);
    font-size: 12px;
  }
  .rel {
    position: relative;
  }
  .hidden {
    display: none;
  }
  .btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .menu {
    position: absolute;
    top: calc(100% + 4px);
    z-index: 20;
    display: flex;
    flex-direction: column;
    min-width: 180px;
    padding: 4px;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
  }
  .menu.right {
    right: 0;
  }
  .menu button {
    padding: 6px 10px;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .menu button:hover {
    background: var(--sc-surface-2);
  }
  .sep {
    height: 1px;
    margin: 4px 0;
    background: var(--sc-line-soft);
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
  }
  .tree {
    flex: 0 0 320px;
    width: 320px;
    min-height: 0;
    display: flex;
    flex-direction: column;
    border-right: 1px solid var(--sc-line-soft);
  }
  .tools {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3);
  }
  .chips {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .chip {
    padding: 2px 8px;
    border: 1px solid var(--sc-line);
    border-radius: 999px;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  .chip[aria-checked='true'] {
    background: var(--sc-accent-soft);
    border-color: transparent;
    color: var(--sc-accent-ink);
  }
  .dot {
    color: var(--sc-muted);
  }
  ul[role='tree'] {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    scrollbar-gutter: stable;
    margin: 0;
    padding: 0 var(--sc-s-2) var(--sc-s-3);
    list-style: none;
  }
  .d1 {
    padding-left: 16px;
  }
  .d2 {
    padding-left: 32px;
  }
  .node {
    width: 100%;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: 4px 8px;
    border: 0;
    border-radius: var(--sc-r-md);
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--sc-fs-sm);
    text-align: left;
    cursor: pointer;
  }
  .node:hover {
    background: var(--sc-surface-2);
  }
  /* the selected row */
  .node.on {
    background: var(--sc-row-selected);
    box-shadow: inset 2px 0 0 var(--sc-accent);
  }
  .nm {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .st {
    color: var(--sc-muted);
    font-size: 11px;
    white-space: nowrap;
  }
  .bi {
    margin-left: auto;
    color: var(--sc-muted);
    font-size: 11px;
  }
  .empty {
    padding: 0 var(--sc-s-3);
  }
  .details {
    flex: 1 1 auto;
    min-width: 0;
    max-width: 640px;
    overflow-y: auto;
    scrollbar-gutter: stable;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding: var(--sc-s-4) var(--sc-s-5);
  }
  .dhead {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .dhead .bi {
    margin-left: 0;
  }
  .details p {
    margin: 0;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-1);
  }
  .danger {
    color: var(--sc-danger);
  }
  .scrim {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--sc-scrim, rgba(0, 0, 0, 0.3));
  }
  .dlg {
    width: min(420px, calc(100vw - 32px));
    max-height: calc(100vh - 64px);
    overflow-y: auto;
    scrollbar-gutter: stable;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding: var(--sc-s-4);
    border-radius: var(--sc-r-xl);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
    font-size: var(--sc-fs-sm);
  }
  .dlg.wide {
    width: min(520px, calc(100vw - 32px));
  }
  .dlg p {
    margin: 0;
  }
  .foot {
    display: flex;
    justify-content: flex-end;
    gap: var(--sc-s-2);
  }
  .check {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  fieldset {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-2);
    margin: 0;
    padding: var(--sc-s-2) var(--sc-s-3) var(--sc-s-3);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
  }
  legend {
    color: var(--sc-muted);
    font-size: 12px;
  }
  .conf {
    margin: 0;
    padding: 0;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .conf li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--sc-s-2);
  }
  .seg {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .seg button {
    padding: 0 4px;
    border: 0;
    background: transparent;
    color: var(--sc-muted);
    font: inherit;
    cursor: pointer;
  }
  .seg button[aria-checked='true'] {
    color: var(--sc-accent-ink);
    font-weight: var(--sc-fw-semibold, 600);
  }
</style>
