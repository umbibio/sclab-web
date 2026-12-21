<!-- The Info page's Dataset tab (docs/contracts/dataset-info.md §2): a form (max 720 px) with a label column (the plain
     label, the CELLxGENE / sclab key under it in monospace, muted) and a field column, in sections: Description (Title,
     Description), Organism and genome (Organism, Genome assembly, Annotation release; Suggest and its dashed line),
     Processing (Pipeline, Version, Reference), Publication (DOI, Accessions), License, People (Contributors, Contact
     email), Defaults (Batch columns, Default embedding). Fields save on blur. State: state/datasetInfo.svelte.ts. -->
<script lang="ts">
  import { tick } from 'svelte';
  import { ACCESSION_DBS, idPlaceholder, INFO_TEXT as T, LICENSES, suggestText } from '../../datasetInfo';
  import { dsInfo } from '../../state/datasetInfo.svelte';
  import { GENOMES_TEXT as GT } from '../../genomes';
  import { genomeForm, genomeStore } from '../../state/genomes.svelte';
  import Icon from '../Icon.svelte';
  import OntologyPopover from './OntologyPopover.svelte';
  import { firstTerm } from '../../glossary';
  import { glossaryHover } from '../../state/glossary.svelte';

  const sg = $derived(dsInfo.suggestion);
  const orgId = $derived(String(dsInfo.info.organism_ontology_term_id ?? ''));
  const orgLabel = $derived(dsInfo.stored('organism'));

  // a checklist item's jump: its field in view
  $effect(() => {
    const f = dsInfo.focus;
    if (!f || dsInfo.tab !== 'dataset') return;
    void tick().then(() => {
      const el = document.querySelector?.(`[data-info-field="${f}"]`) as HTMLElement | null;
      el?.scrollIntoView?.({ block: 'center' });
      (el?.querySelector('input, textarea, select, button') as HTMLElement | null)?.focus();
      dsInfo.focus = null;
    });
  });
</script>

{#snippet text(name: string, label: string, key: string, opts: { area?: boolean; placeholder?: string; type?: string; list?: string } = {})}
  <div class="row" data-info-field={name}>
    <label class="lab" for="info-{name}">
      <span use:glossaryHover={firstTerm(label)}>{label}</span>
      <code class="key">{key}</code>
    </label>
    <div class="val">
      {#if opts.area}
        <textarea id="info-{name}" class="field" data-sc="field" name="info-{name}" rows="4" value={dsInfo.text(name)} oninput={(e) => dsInfo.type(name, e.currentTarget.value)} onblur={() => void dsInfo.commit(name)}></textarea>
      {:else}
        <input id="info-{name}" class="field" data-sc="field" name="info-{name}" type={opts.type ?? 'text'} spellcheck="false" placeholder={opts.placeholder} list={opts.list} value={dsInfo.text(name)} oninput={(e) => dsInfo.type(name, e.currentTarget.value)} onblur={() => void dsInfo.commit(name)} />
      {/if}
      {#if name === 'publication_doi' && dsInfo.doiBad}<span class="amber" role="status" data-info-bad-doi>{T.badDoi}</span>{/if}
    </div>
  </div>
{/snippet}

<form class="form" onsubmit={(e) => e.preventDefault()} data-info-dataset>
  <section>
    <h3>{T.secDescription}</h3>
    {@render text('title', T.title, 'title')}
    {@render text('description', T.description, 'description', { area: true })}
  </section>

  <section>
    <h3>{T.secOrganism}</h3>
    <div class="row" data-info-field="organism">
      <span class="lab">
        <span>{T.organism}</span>
        <code class="key">organism_ontology_term_id</code>
      </span>
      <div class="val rel">
        <button type="button" class="field pick" data-sc="field" data-info-organism aria-haspopup="dialog" aria-expanded={dsInfo.pop?.row === null} onclick={() => dsInfo.openOrganism()}>
          <span>{orgLabel || orgId}</span>
          {#if orgId}<span class="dot" title={T.dotTip(orgLabel, orgId)} aria-label={T.dotTip(orgLabel, orgId)} data-info-dot></span>{/if}
        </button>
        {#if dsInfo.pop?.row === null && dsInfo.pop.col === 'organism'}<OntologyPopover label={T.organism} placeholder={idPlaceholder('organism')} />{/if}
      </div>
    </div>
    {@render text('assembly', T.assembly, 'genome.assembly', { list: 'info-genomes' })}
    <datalist id="info-genomes">
      {#each genomeStore.reg.genomes.filter((x) => !x.organism_level) as g (g.id)}<option value={g.name}>{g.organism_name}</option>{/each}
    </datalist>
    {#if dsInfo.notInGenomes && dsInfo.drafts.assembly === undefined}
      <div class="row sub" data-info-not-in-genomes>
        <span class="lab"></span>
        <div class="val">
          <span class="muted">{GT.notInGenomes} · <button type="button" class="link" data-sc="link" data-info-add-genome onclick={() => genomeForm.open(dsInfo.stored('assembly'), (id) => void dsInfo.linkGenome(id))}>{GT.addGenomeEllipsis}</button></span>
        </div>
      </div>
    {/if}
    <div class="row sub">
      <span class="lab"></span>
      <div class="val">
        {#if !dsInfo.suggesting}
          <button type="button" class="link" data-sc="link" data-info-suggest onclick={() => dsInfo.showSuggest()}>{T.suggest}</button>
        {:else if sg}
          <button type="button" class="suggest" data-info-suggestion onclick={() => void dsInfo.acceptSuggest()}>{suggestText(sg)}</button>
        {/if}
      </div>
    </div>
    {@render text('annotation', T.annotation, 'genome.annotation')}
  </section>

  <section>
    <h3>{T.secProcessing}</h3>
    {@render text('pipeline', T.pipeline, 'pipeline.name')}
    {@render text('pipeline_version', T.version, 'pipeline.version')}
    {@render text('pipeline_reference', T.reference, 'pipeline.reference', { placeholder: T.referenceHint })}
  </section>

  <section>
    <h3>{T.secPublication}</h3>
    {@render text('publication_doi', T.doi, 'publication_doi')}
    <div class="row" data-info-field="accessions">
      <span class="lab">
        <span use:glossaryHover={firstTerm(T.accessions)}>{T.accessions}</span>
        <code class="key">accessions</code>
      </span>
      <div class="val rows" data-info-accessions>
        {#each dsInfo.accessions as a, i (i)}
          <div class="rep">
            <select class="field db" data-sc="field" name="info-acc-db-{i}" aria-label={T.accType} value={a.db} onchange={(e) => (dsInfo.setAccession(i, 'db', e.currentTarget.value), void dsInfo.commitAccessions())}>
              {#each ACCESSION_DBS as db (db)}<option value={db}>{db}</option>{/each}
            </select>
            <input class="field mono" data-sc="field" name="info-acc-id-{i}" aria-label={T.accId} placeholder={T.accId} spellcheck="false" value={a.id} oninput={(e) => dsInfo.setAccession(i, 'id', e.currentTarget.value)} onblur={() => void dsInfo.commitAccessions()} />
            <button type="button" class="x" data-sc="btn-icon" aria-label={T.remove} title={T.remove} onclick={() => void dsInfo.removeAccession(i)}><Icon name="x" size={14} /></button>
          </div>
        {/each}
        <button type="button" class="link" data-sc="link" data-info-add-accession onclick={() => dsInfo.addAccession()}>{T.addAccession}</button>
      </div>
    </div>
  </section>

  <section>
    <h3>{T.secLicense}</h3>
    <div class="row" data-info-field="license">
      <label class="lab" for="info-license">
        <span>{T.license}</span>
        <code class="key">license</code>
      </label>
      <div class="val">
        <select id="info-license" class="field" data-sc="field" name="info-license" value={dsInfo.licenseSel} onchange={(e) => void dsInfo.setLicense(e.currentTarget.value)}>
          <option value=""></option>
          {#each LICENSES as l (l.value)}<option value={l.value}>{l.label}</option>{/each}
          <option value="other">{T.licenseOther}</option>
        </select>
        {#if dsInfo.licenseSel === 'other'}
          <input class="field" data-sc="field" name="info-license-other" aria-label={T.licenseOtherLabel} spellcheck="false" value={dsInfo.text('license_other')} oninput={(e) => dsInfo.type('license_other', e.currentTarget.value)} onblur={() => void dsInfo.commit('license_other')} data-info-license-other />
        {/if}
      </div>
    </div>
  </section>

  <section>
    <h3>{T.secPeople}</h3>
    <div class="row" data-info-field="contributors">
      <span class="lab">
        <span>{T.contributors}</span>
        <code class="key">contributors</code>
      </span>
      <div class="val rows" data-info-contributors>
        {#each dsInfo.contributors as c, i (i)}
          <div class="rep three">
            <input class="field" data-sc="field" name="info-person-name-{i}" aria-label={T.name} placeholder={T.name} spellcheck="false" value={c.name} oninput={(e) => dsInfo.setContributor(i, 'name', e.currentTarget.value)} onblur={() => void dsInfo.commitContributors()} />
            <input class="field mono" data-sc="field" name="info-person-orcid-{i}" aria-label={T.orcid} placeholder="{T.orcid} {T.orcidOptional}" spellcheck="false" value={c.orcid} oninput={(e) => dsInfo.setContributor(i, 'orcid', e.currentTarget.value)} onblur={() => void dsInfo.commitContributors()} />
            <input class="field" data-sc="field" name="info-person-role-{i}" aria-label={T.role} placeholder={T.role} spellcheck="false" value={c.role} oninput={(e) => dsInfo.setContributor(i, 'role', e.currentTarget.value)} onblur={() => void dsInfo.commitContributors()} />
            <button type="button" class="x" data-sc="btn-icon" aria-label={T.remove} title={T.remove} onclick={() => void dsInfo.removeContributor(i)}><Icon name="x" size={14} /></button>
          </div>
        {/each}
        <button type="button" class="link" data-sc="link" data-info-add-contributor onclick={() => dsInfo.addContributor()}>{T.addContributor}</button>
      </div>
    </div>
    {@render text('contact', T.contact, 'contact', { type: 'email' })}
  </section>

  <section>
    <h3>{T.secDefaults}</h3>
    <div class="row" data-info-field="batch_condition">
      <span class="lab">
        <span use:glossaryHover={firstTerm(T.batchColumns)}>{T.batchColumns}</span>
        <code class="key">batch_condition</code>
      </span>
      <div class="val checks" role="group" aria-label={T.batchColumns} data-info-batch>
        {#each dsInfo.rowColumns as c (c)}
          <label class="check"><input type="checkbox" name="info-batch-{c}" checked={dsInfo.batchColumns.includes(c)} onchange={() => void dsInfo.toggleBatch(c)} /><span class="mono">{c}</span></label>
        {/each}
        {#if dsInfo.batchHint}<p class="hint" data-info-hint>{dsInfo.batchHint}</p>{/if}
      </div>
    </div>
    <div class="row" data-info-field="default_embedding">
      <label class="lab" for="info-embedding">
        <span>{T.defaultEmbedding}</span>
        <code class="key">default_embedding</code>
      </label>
      <div class="val">
        <select id="info-embedding" class="field" data-sc="field" name="info-embedding" value={String(dsInfo.info.default_embedding ?? '')} onchange={(e) => void dsInfo.setEmbedding(e.currentTarget.value)}>
          <option value="">{T.none}</option>
          {#each dsInfo.embeddings as k (k)}<option value={k}>{k}</option>{/each}
        </select>
      </div>
    </div>
  </section>
</form>

<style>
  .form {
    max-width: 720px;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-5);
  }
  h3 {
    margin: 0 0 var(--sc-s-2);
    font-size: var(--sc-fs-md, 14px);
    font-weight: var(--sc-fw-semibold, 600);
  }
  .row {
    display: grid;
    grid-template-columns: 200px 1fr;
    gap: var(--sc-s-3);
    padding: 6px 0;
  }
  .row.sub {
    padding-top: 0;
  }
  .lab {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--sc-fs-sm);
  }
  .key {
    color: var(--sc-muted);
    font-family: var(--sc-font-mono, monospace);
    font-size: 11px;
  }
  .val {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .hint {
    flex-basis: 100%;
    margin: 0;
    color: var(--sc-muted);
    font-size: 12px;
  }
  .rel {
    position: relative;
  }
  .field {
    width: 100%;
    box-sizing: border-box;
  }
  .pick {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 28px;
    text-align: left;
    cursor: pointer;
  }
  .dot {
    width: 6px;
    height: 6px;
    flex: none;
    border-radius: 50%;
    background: var(--sc-accent);
  }
  .rows {
    gap: 6px;
  }
  .rep {
    display: grid;
    grid-template-columns: 140px 1fr 24px;
    gap: 6px;
    align-items: center;
  }
  .rep.three {
    grid-template-columns: 1fr 1fr 1fr 24px;
  }
  .x {
    width: 24px;
    height: 24px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .link {
    align-self: flex-start;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link, var(--sc-accent-ink));
    font: inherit;
    font-size: var(--sc-fs-sm);
    cursor: pointer;
  }
  .suggest {
    align-self: flex-start;
    padding: 2px 8px;
    border: 1px dashed var(--sc-line);
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-muted);
    font: inherit;
    font-size: var(--sc-fs-sm);
    cursor: pointer;
  }
  .muted {
    color: var(--sc-muted);
    font-size: 12px;
  }
  .amber {
    color: var(--sc-warn-ink);
    font-size: 12px;
  }
  .checks {
    flex-direction: row;
    flex-wrap: wrap;
    gap: 4px 12px;
  }
  .check {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: var(--sc-fs-sm);
  }
  .mono {
    font-family: var(--sc-font-mono, monospace);
  }
</style>
