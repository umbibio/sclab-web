<!-- The dataset view's Info tab (docs/contracts/datasets-page.md; labels left 180 px, fields right, max 760 px; edits save
     on change): "Differs from the raw source · Update source · Keep", Sample › Species in sample (rows of a species
     lookup + strain; Mockups layouts/specs/organism-lookup.md, state/speciesField.svelte.ts), Alignment › Reference (the
     library's references, the genomes in it) and Gene info (read only: GeneInfoRow), Description (Title, Description,
     Tissue, Assay, Suspension type, Donor, Development stage), Publishing (Checklist, CELLxGENE organism). The current
     dataset writes through sclab's Edit Dataset Info (state/datasetInfo.svelte.ts); another one keeps the edit in its
     record, written into the data when it is next opened. -->
<script lang="ts">
  import { DSP_TEXT as T } from '../../storage/records';
  import { datasetsPage as dp, type DsRow } from '../../state/datasetsPage.svelte';
  import { dsInfo } from '../../state/datasetInfo.svelte';
  import { genomeStore } from '../../state/genomes.svelte';
  import { genomesPage } from '../../state/genomesPage.svelte';
  import { library } from '../../state/references.svelte';
  import { records } from '../../state/records.svelte';
  import { componentView, datasetLine, REF_TEXT, refSummary } from '../../references';
  import { GENOMES_TEXT, taxonUrl } from '../../genomes';
  import { speciesField as spf, type SpOpt } from '../../state/speciesField.svelte';
  import { TAXON_TEXT as X } from '../../taxonomy';
  import { tick } from 'svelte';
  import { ui } from '../../state/ui.svelte';
  import Icon from '../Icon.svelte';
  import InfoChip from './InfoChip.svelte';
  import GeneInfoRow from './GeneInfoRow.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { latestByGenome } from '../../state/geneInfoRecords';

  let { row }: { row: DsRow } = $props();

  // strings of the Info tab (Mockups datasets-page-mock.md, "Info tab")
  const S = {
    sample: 'Sample',
    species: 'Species in sample',
    strain: 'Strain · optional',
    removeSp: (s: string) => `Remove ${s}`,
    addSpecies: '+ Add species',
    strainNote: "The sample's strain can differ from the reference's",
    alignment: 'Alignment',
    reference: 'Reference',
    notSet: 'Not set',
    addGenome: 'Add genome…',
    notChecked: "Not set · gene IDs aren't checked",
    geneInfo: 'Gene info',
    use: (name: string) => `Use ${name}`,
    description: 'Description',
    title: 'Title',
    descr: 'Description',
    tissue: 'Tissue',
    assay: 'Assay',
    suspension: 'Suspension type',
    donor: 'Donor',
    stage: 'Development stage',
    publishing: 'Publishing',
    checklist: 'Checklist',
    cxg: 'CELLxGENE organism',
    oneOrganism: 'One organism per CELLxGENE dataset',
    setSpecies: 'Set the species first',
  };
  const TEXT_FIELDS: { key: string; label: string; ph: string; obs: boolean }[] = [
    { key: 'tissue', label: S.tissue, ph: 'e.g. spleen', obs: true },
    { key: 'assay', label: S.assay, ph: "e.g. 10x 3' v3", obs: true },
    { key: 'donor_id', label: S.donor, ph: 'e.g. D1', obs: true },
    { key: 'development_stage', label: S.stage, ph: 'e.g. human adult stage', obs: true },
  ];

  const live = $derived(row.current && !!dsInfo.data && dsInfo.forCurrent);
  const info = $derived<Record<string, unknown>>((live ? dsInfo.info : row.e.info) ?? {});
  const reg = $derived(genomeStore.reg);
  const raw = $derived(dp.differs(row));
  const showDiffers = $derived(!!raw);
  const species = $derived(spf.items(row));
  const spCount = $derived(spf.count(row));
  const orgName = (id: string) => spf.nameOf(id);
  /** the reference's species the rows don't list ("In the reference · …" + Add) */
  const refMissing = $derived(spf.refMissing(row).map((id) => orgName(id)));
  let formEl: HTMLDivElement | undefined = $state();
  // a field to focus once it is rendered (after a pick: Strain; after ×: the row before; the checklist's organism item;
  // the taxon ID field when it opens, the tag again after Enter or Escape there)
  $effect(() => {
    const f = spf.focusTo;
    void species;
    void spCount;
    void spf.taxonEdit;
    if (!f || f.id !== row.id || !formEl) return;
    const el = formEl.querySelector<HTMLElement>(`[data-spf-${f.part === 'tag' ? 'tagbtn' : f.part}="${f.i}"]`);
    if (el) {
      spf.focusTo = null;
      void tick().then(() => el.focus());
    }
  });
  $effect(() => {
    if (dsInfo.focus === 'organism' && row.current) {
      dsInfo.focus = null;
      spf.focusTo = { id: row.id, i: 0, part: 'species' };
    }
  });
  function spKey(e: KeyboardEvent, i: number) {
    // Escape is the field's: it never reaches the page (which would leave the dataset view)
    if (e.key === 'Escape') e.stopPropagation();
    if (spf.key(row, i, e.key)) e.preventDefault();
  }
  function taxKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      spf.cancelTaxon();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      void spf.commitTaxon(row, true);
    }
  }
  /** Strain: Escape puts the stored strain back and stays here (never leaves the dataset view) */
  function strainKey(e: KeyboardEvent, strain: string) {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLInputElement).value = strain;
  }
  const optId = (i: number, k: number) => `spf-opt-${i}-${k}`;
  const refId = $derived(typeof info.reference === 'string' ? info.reference : '');
  const ref = $derived(refId ? library.get(refId) : null);
  /** a reference not in the library: its name as last seen */
  const refName = $derived(refId ? dp.refNameOf(refId, row.e) : '');
  /** Add genome…: the Genomes page's assistant (a reference not in the library: its name filled in) */
  function addGenome(name: string) {
    ui.goto('genomes');
    genomesPage.openWizard('lib');
    if (name) genomesPage.wiz?.setName(name);
  }
  const comps = $derived(ref ? ref.components.map((c) => componentView(reg, c)) : []);
  /** Gene info (specs gene-aliases.md §7): the open dataset's History, else what its record held when last open */
  const geneRuns = $derived(row.current ? latestByGenome(dataset.summary?.history) : (row.r?.geneInfo ?? []));
  /** the open dataset's genes against the reference (the Genomes page's line) */
  const geneLine = $derived.by(() => {
    if (!live || !ref) return null;
    const sum = library.summary(ref);
    return sum?.rows ? datasetLine(sum.dataset, sum.rows) : null;
  });
  /** a field's ontology term ID (tissue_ontology_term_id, …): the tag at the field's right end */
  const termOf = (key: string) => (live ? obsValue(`${key}_ontology_term_id`) : typeof info[`${key}_ontology_term_id`] === 'string' ? (info[`${key}_ontology_term_id`] as string) : '');
  const checklist = $derived(live ? null : (row.e.checklist ?? []));
  /** the one library reference with exactly the dataset's species ("Use …") */
  const fit = $derived.by(() => {
    if (refId || !species.length) return null;
    const want = new Set(species.map((s) => orgName(s.organism)));
    const ok = library.refs.filter((r) => {
      const have = new Set(r.components.map((c) => componentView(reg, c).species).filter(Boolean));
      return have.size === want.size && [...want].every((x) => have.has(x));
    });
    return ok.length === 1 ? ok[0] : null;
  });

  /** an obs field's value: the one value every sample has ('' none or mixed) */
  function obsValue(key: string): string {
    if (!live) return typeof info[key] === 'string' ? (info[key] as string) : '';
    const vals = dsInfo.samples?.values[key] ?? [];
    const set = new Set(vals.map((v) => (typeof v === 'string' ? v : '')));
    return set.size === 1 ? [...set][0] : '';
  }
  const textOf = (key: string, obs: boolean) => (obs ? obsValue(key) : typeof info[key] === 'string' ? (info[key] as string) : '');

  async function save(patch: Record<string, unknown>) {
    if (live) await dsInfo.save(patch);
    else records.setInfo(row.id, patch, true);
  }
  async function setText(key: string, obs: boolean, value: string) {
    const v = value.trim();
    if (v === textOf(key, obs)) return;
    if (live && obs) await dsInfo.setAll(key, v);
    else await save({ [key]: v || null });
  }
  const strainsOf = (org: string) => {
    const id = spf.org(org)?.id ?? org;
    return reg.strains.filter((s) => s.organism === id);
  };
  /** CELLxGENE's organism: uns organism + organism_ontology_term_id */
  const cxgOrg = $derived(typeof info.organism === 'string' ? info.organism : '');
  function setCxg(id: string) {
    const o = reg.organisms.find((x) => x.id === id);
    void save({ organism: o?.name ?? null, organism_ontology_term_id: o?.taxon_id ? `NCBITaxon:${o.taxon_id}` : null });
  }
</script>

{#snippet option(opt: SpOpt, i: number, k: number, hi: number, q = '')}
  {@const m = opt.kind === 'lib' ? opt.m : opt.kind === 'ncbi' ? { name: opt.hit.name, common: opt.hit.common, taxon: opt.hit.taxon } : null}
  <button
    type="button"
    role="option"
    class="opt"
    class:on={k === hi}
    id={optId(i, k)}
    aria-selected={k === hi}
    aria-label={m ? X.rowName(m.name, m.common, m.taxon) : undefined}
    title={opt.kind === 'lookup' ? X.lookUpTip(q) : m ? [m.name, m.common, m.taxon ? X.tag(m.taxon) : ''].filter(Boolean).join(' · ') : undefined}
    data-spf-opt={opt.kind}
    onpointerdown={(e) => e.preventDefault()}
    onclick={() => void spf.choose(row, opt)}
  >
    {#if m}
      <span class="sp"><span class="sci">{m.name}</span>{#if m.common}<span class="cn muted">&nbsp;· {m.common}</span>{/if}</span>
      {#if m.taxon}<span class="rt muted mono">{X.tag(m.taxon)}</span>{/if}
    {:else if opt.kind === 'lookup'}
      <span class="nm">{X.lookUp(q)}</span>
    {:else if opt.kind === 'retry'}
      <span class="nm">{X.retry}</span>
    {:else if opt.kind === 'new'}
      <span class="nm">{REF_TEXT.newSpecies(opt.name)}</span>
    {/if}
  </button>
{/snippet}

{#snippet textField(f: { key: string; label: string; ph: string; obs: boolean })}
  {@const term = termOf(f.key)}
  <div class="irow">
    <label class="lab" for="dsi-{f.key}">{f.label}</label>
    <span class="fwrap">
      <input id="dsi-{f.key}" class="field" class:with-term={!!term} data-sc="field" type="text" placeholder={f.ph} value={textOf(f.key, f.obs)} onchange={(e) => void setText(f.key, f.obs, e.currentTarget.value)} />
      {#if term}<span class="term" title={term} data-dsi-term={f.key}>{term}</span>{/if}
    </span>
  </div>
{/snippet}

<div class="form" data-dsv-info bind:this={formEl}>
  {#if showDiffers && raw}
    <p class="muted differs" data-dsv-differs>
      {T.differs}
      <button type="button" class="link" data-sc="link" onclick={() => dp.updateSource(row)}>{T.updateSource}</button>
      <span>·</span>
      <button type="button" class="link" data-sc="link" onclick={() => dp.keepInfo(row)}>{T.keepInfo}</button>
    </p>
  {/if}

  <section class="sec" aria-labelledby="dsi-sample">
    <h2 id="dsi-sample">{S.sample}</h2>
    <div class="irow">
      <span class="lab">{S.species}</span>
      <div class="col">
        {#each Array.from({ length: spCount }, (_, k) => k) as i (i)}
          {@const it = species[i]}
          {@const o = it ? spf.org(it.organism) : undefined}
          {@const tax = it ? spf.taxonOf(it) : ''}
          {@const mine = spf.isMine(o)}
          {@const here = spf.at?.id === row.id && spf.at.i === i}
          {@const v = here && spf.open ? spf.view(row) : null}
          {@const tx = spf.taxonEdit?.id === row.id && spf.taxonEdit.i === i ? spf.taxonEdit : null}
          <div class="sprow" data-spf-row={i}>
            <span class="spwrap">
              <input
                class="field spfield"
                class:with-term={!!it && !tx}
                data-sc="field"
                data-spf-field
                data-spf-species={i}
                type="text"
                name="species-{i}"
                role="combobox"
                aria-label={S.species}
                aria-expanded={!!v}
                aria-controls="spf-list-{i}"
                aria-autocomplete="list"
                aria-activedescendant={v && v.hi >= 0 ? optId(i, v.hi) : undefined}
                autocomplete="off"
                spellcheck="false"
                placeholder={REF_TEXT.searchSpecies}
                value={here ? spf.text : it ? orgName(it.organism) : ''}
                title={it && !o ? it.organism : undefined}
                onfocus={(e) => {
                  spf.focus(row, i);
                  e.currentTarget.select();
                }}
                onclick={() => spf.openList(row, i)}
                oninput={(e) => spf.type(row, i, e.currentTarget.value)}
                onkeydown={(e) => spKey(e, i)}
                onblur={() => spf.leave(row)}
              />
              {#if it && !tx}
                {#if !o}
                  <span class="term nil muted" data-spf-missing>{T.notInLibrary}</span>
                {:else if mine && tax}
                  <button type="button" class="term tagbtn" data-spf-tag={i} data-spf-tagbtn={i} title={X.tag(tax)} onclick={() => spf.editTaxon(row, i)}>{X.tag(tax)}</button>
                {:else if mine}
                  <button type="button" class="term addtax" data-spf-addtax={i} data-spf-tagbtn={i} title={GENOMES_TEXT.noTaxon} onclick={() => spf.editTaxon(row, i)}>{X.addTaxon}</button>
                {:else if tax}
                  <span class="term" data-spf-tag={i} title={X.tag(tax)}>{X.tag(tax)}</span>
                {/if}
              {/if}
              {#if v}
                <div class="splist" id="spf-list-{i}" role="listbox" tabindex="-1" aria-label={S.species} data-spf-list onpointerdown={(e) => e.preventDefault()}>
                  {#each v.lib as opt (opt)}{@render option(opt, i, v.opts.indexOf(opt), v.hi)}{/each}
                  {#if v.noMatch}<div class="line muted" data-spf-nomatch>{X.noMatch}</div>{/if}
                  {#if v.action || v.results || v.notFound || v.error || v.newRow}<div class="hair" role="separator"></div>{/if}
                  {#if v.action?.state === 'ready'}
                    {@render option({ kind: 'lookup' }, i, v.opts.findIndex((x) => x.kind === 'lookup'), v.hi, v.action.q)}
                  {:else if v.action?.state === 'offline'}
                    <div class="opt off" role="option" aria-selected="false" aria-disabled="true" data-spf-lookup="off">
                      <span class="nm">{X.lookUp(v.action.q)}</span><span class="rt muted">{X.offline}</span>
                    </div>
                  {:else if v.action?.state === 'running'}
                    <div class="opt off" role="option" aria-selected="false" aria-disabled="true" data-spf-running>
                      <span class="spin" aria-hidden="true"><Icon name="loader-circle" size={14} /></span><span class="nm">{X.looking}</span>
                    </div>
                  {/if}
                  {#if v.results}
                    <div role="group" aria-labelledby="spf-head-{i}" data-spf-results>
                      <div class="head muted" id="spf-head-{i}">{X.head}</div>
                      {#each v.results.rows as opt (opt)}{@render option(opt, i, v.opts.indexOf(opt), v.hi)}{/each}
                      {#if v.results.more}<div class="line muted" data-spf-more>{v.results.more}</div>{/if}
                    </div>
                  {/if}
                  {#if v.notFound}<div class="line muted" data-spf-notfound>{X.notFound}</div>{/if}
                  {#if v.error}
                    <div class="line" data-spf-error>{v.error}</div>
                    {@render option({ kind: 'retry' }, i, v.opts.findIndex((x) => x.kind === 'retry'), v.hi)}
                  {/if}
                  {#if v.newRow}{@render option(v.newRow, i, v.opts.indexOf(v.newRow), v.hi)}{/if}
                </div>
              {/if}
              {#if here}<span class="visually-hidden" aria-live="polite">{v?.live ?? ''}</span>{/if}
            </span>
            {#if it}
              <input class="field strain" data-sc="field" data-spf-field type="text" name="strain-{i}" data-spf-strain={i} list="dsi-strains-{i}" placeholder={S.strain} aria-label={S.strain} value={it.strain} onkeydown={(e) => strainKey(e, it.strain)} onchange={(e) => void spf.setStrain(row, i, e.currentTarget.value)} />
              <datalist id="dsi-strains-{i}">{#each strainsOf(it.organism) as st (st.id)}<option value={st.name}></option>{/each}</datalist>
              <button type="button" class="x" aria-label={S.removeSp(orgName(it.organism))} title={S.removeSp(orgName(it.organism))} onclick={() => spf.remove(row, i)}><Icon name="x" size={14} /></button>
            {/if}
          </div>
          {#if tx}
            <div class="sprow txrow" data-spf-txrow={i}>
              <label class="txlab small" for="spf-taxon-{i}">{REF_TEXT.taxon}</label>
              <input
                id="spf-taxon-{i}"
                class="field tx"
                data-sc="field"
                data-spf-field
                data-spf-taxon={i}
                type="text"
                inputmode="numeric"
                autocomplete="off"
                value={tx.text}
                oninput={(e) => spf.typeTaxon(e.currentTarget.value)}
                onkeydown={taxKey}
                onblur={() => void spf.commitTaxon(row)}
              />
              <a class="link" data-sc="link" href={taxonUrl(tx.text.trim(), orgName(it?.organism ?? ''))} target="_blank" rel="noopener noreferrer" data-spf-ncbi-link>{GENOMES_TEXT.lookUp}</a>
            </div>
          {/if}
          {#if tx?.error}<span class="small amber" data-spf-taxon-error>{tx.error}</span>{/if}
          {#if it && !o}
            <span class="small" data-spf-missing-line={i}><button type="button" class="link" data-sc="link" data-spf-addlib={i} onclick={() => void spf.addToLibrary(row, i)}>{X.addToLibrary}</button></span>
          {/if}
        {/each}
        {#if refMissing.length}
          <span class="muted small" data-spf-inref>{X.inReference(refMissing)}&nbsp;<button type="button" class="link" data-sc="link" onclick={() => void spf.addFromReference(row)}>{X.add}</button></span>
        {/if}
        {#if species.length && spf.adding !== row.id}
          <button type="button" class="link" data-sc="link" data-spf-add onclick={() => spf.addRow(row)}>{S.addSpecies}</button>
        {/if}
        <span class="muted small">{S.strainNote}</span>
      </div>
    </div>
  </section>

  <section class="sec" aria-labelledby="dsi-align">
    <h2 id="dsi-align">{S.alignment}</h2>
    <div class="irow">
      <span class="lab">{S.reference}</span>
      <div class="col">
        <div class="sprow">
          <select class="field wide" data-sc="field" name="reference" aria-label={S.reference} value={refId} onchange={(e) => void save({ reference: e.currentTarget.value || null })}>
            <option value="">{S.notSet}</option>
            {#each library.refs as r (r.id)}<option value={r.id}>{r.name}</option>{/each}
            {#if refId && !ref}<option value={refId}>{refName}</option>{/if}
          </select>
          <button type="button" class="link" data-sc="link" data-dsi-add-genome onclick={() => addGenome(refId && !ref ? refName : '')}>{S.addGenome}</button>
        </div>
        {#if ref}
          <span class="muted small ell" title={refSummary(reg, ref)}>{comps.map((c) => [c.species, c.tag, c.release].filter(Boolean).join(' · ')).join(' + ')}</span>
          {#if geneLine}
            <span class="small gline" class:amber={geneLine.warn} data-dsi-genes><Icon name={geneLine.warn ? 'triangle-alert' : 'check'} size={14} />{geneLine.text}</span>
          {/if}
        {:else if refId}
          <span class="small ell" title={`${refName} ${T.notInLibrary}`} data-dsi-ref-missing>{refName} <span class="muted">{T.notInLibrary}</span></span>
        {:else}
          <span class="muted small">{S.notChecked}{#if fit}&nbsp;<button type="button" class="link" data-sc="link" onclick={() => void save({ reference: fit.id })}>{S.use(fit.name)}</button>{/if}</span>
        {/if}
      </div>
    </div>
    <div class="irow">
      <span class="lab">{S.geneInfo}</span>
      <div class="col"><GeneInfoRow runs={geneRuns} open={row.current} /></div>
    </div>
  </section>

  <section class="sec" aria-labelledby="dsi-desc">
    <h2 id="dsi-desc">{S.description}</h2>
    <div class="irow">
      <label class="lab" for="dsi-title">{S.title}</label>
      <input id="dsi-title" class="field" data-sc="field" type="text" value={textOf('title', false)} onchange={(e) => void setText('title', false, e.currentTarget.value)} />
    </div>
    <div class="irow">
      <label class="lab" for="dsi-descr">{S.descr}</label>
      <textarea id="dsi-descr" class="field area" data-sc="field" rows="3" value={textOf('description', false)} onchange={(e) => void setText('description', false, e.currentTarget.value)}></textarea>
    </div>
    {#each TEXT_FIELDS.slice(0, 2) as f (f.key)}
      {@render textField(f)}
    {/each}
    <div class="irow">
      <label class="lab" for="dsi-susp">{S.suspension}</label>
      <select id="dsi-susp" class="field narrow" data-sc="field" value={textOf('suspension_type', true)} onchange={(e) => void setText('suspension_type', true, e.currentTarget.value)}>
        <option value="">{S.notSet}</option>
        <option value="cell">cell</option>
        <option value="nucleus">nucleus</option>
        <option value="na">na</option>
      </select>
    </div>
    {#each TEXT_FIELDS.slice(2) as f (f.key)}
      {@render textField(f)}
    {/each}
  </section>

  <section class="sec" aria-labelledby="dsi-pub">
    <h2 id="dsi-pub">{S.publishing}</h2>
    {#if live || checklist?.length}
      <div class="irow">
        <span class="lab">{S.checklist}</span>
        <div class="col">{#if live}<InfoChip />{:else}<InfoChip items={checklist} id="info-check-{row.id}" onjump={() => (dsInfo.checkOpen = false)} />{/if}</div>
      </div>
    {/if}
    <div class="irow">
      <span class="lab">{S.cxg}</span>
      <div class="col">
        {#if !species.length}
          <span class="muted small">{S.setSpecies}</span>
        {:else if species.length === 1}
          <span>{orgName(species[0].organism)}</span>
        {:else}
          <select class="field narrow" data-sc="field" name="cxg-organism" aria-label={S.cxg} value={reg.organisms.find((o) => o.name === cxgOrg)?.id ?? ''} onchange={(e) => setCxg(e.currentTarget.value)}>
            <option value="">{S.notSet}</option>
            {#each species as s (s.organism)}<option value={s.organism}>{orgName(s.organism)}</option>{/each}
          </select>
          <span class="muted small">{S.oneOrganism}</span>
        {/if}
      </div>
    </div>
  </section>
</div>

<style>
  .form {
    /* GeneInfoRow folds its counts under 760 px */
    container: dsinfo / inline-size;
    max-width: 760px;
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-6);
  }
  .sec {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  h2 {
    margin: 0;
    padding-bottom: var(--sc-s-1);
    border-bottom: 1px solid var(--sc-line-soft);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
  }
  .irow {
    display: grid;
    grid-template-columns: 180px minmax(0, 1fr);
    gap: var(--sc-s-3);
    align-items: start;
  }
  .lab {
    padding-top: var(--sc-s-1-5);
    font-size: var(--sc-fs-sm);
    color: var(--sc-ink-2);
  }
  .col {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sc-s-2);
    min-width: 0;
  }
  .sprow {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .field {
    height: var(--sc-h-md);
    min-width: 0;
    text-overflow: ellipsis;
  }
  .wide {
    width: 320px;
  }
  .narrow {
    width: 200px;
  }
  .area {
    height: auto;
    resize: vertical;
  }
  .x {
    width: var(--sc-h-sm);
    height: var(--sc-h-sm);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-muted);
    cursor: pointer;
  }
  .x:hover {
    background: var(--sc-surface-2);
    color: var(--sc-ink);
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
  .fwrap {
    position: relative;
    display: flex;
    min-width: 0;
  }
  .fwrap .field {
    flex: 1 1 auto;
  }
  .field.with-term {
    padding-right: calc(var(--sc-w-col-md) + var(--sc-s-8));
  }
  .term {
    position: absolute;
    top: 50%;
    right: var(--sc-s-1-5);
    max-width: calc(var(--sc-w-col-md) + var(--sc-s-6));
    transform: translateY(-50%);
    padding: 0 var(--sc-s-1);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-xs);
    color: var(--sc-ink-2);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    pointer-events: none;
  }
  .gline {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-1);
    color: var(--sc-ok-ink);
  }
  .amber {
    color: var(--sc-warn-ink);
  }
  .muted {
    color: var(--sc-muted);
  }
  .small {
    font-size: var(--sc-fs-sm);
  }
  .ell {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .differs {
    margin: 0;
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-1);
  }
  /* the species field keeps the old select's width: the full name shows at rest */
  .spwrap {
    position: relative;
    display: flex;
    flex: 0 0 320px;
    width: 320px;
  }
  .strain {
    flex: 0 0 200px;
    width: 200px;
  }
  .txrow {
    white-space: nowrap;
  }
  .txrow > * {
    flex: none;
  }
  .spfield {
    flex: 1 1 auto;
  }
  .tagbtn,
  .addtax {
    pointer-events: auto;
    background: var(--sc-surface);
    cursor: pointer;
  }
  .addtax {
    border: 0;
    color: var(--sc-link);
    font-family: inherit;
  }
  .nil {
    border: 0;
    font-family: inherit;
  }
  .splist {
    position: absolute;
    z-index: 5;
    top: calc(100% + var(--sc-s-1));
    left: 0;
    width: max-content;
    min-width: 440px;
    max-width: 520px;
    max-height: 320px;
    overflow-y: auto;
    padding: var(--sc-s-1);
    display: flex;
    flex-direction: column;
    background: var(--sc-surface);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    box-shadow: var(--sc-shadow-2);
  }
  .opt {
    width: 100%;
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-row);
    padding: 0 var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    font-size: var(--sc-fs-sm);
    text-align: left;
    cursor: pointer;
  }
  .opt:hover {
    background: var(--sc-surface-2);
  }
  .opt.on {
    background: var(--sc-accent-soft);
  }
  .opt.off {
    color: var(--sc-muted);
    cursor: default;
  }
  .opt.off:hover {
    background: transparent;
  }
  .nm {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .rt {
    flex: none;
  }
  /* a species row: the scientific name is never cut; past the list's 520 px the common name is (the row's tooltip has
     it all) */
  .sp {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    white-space: nowrap;
  }
  .sci {
    flex: none;
  }
  .cn {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .mono {
    font-family: var(--sc-font-mono);
  }
  .line {
    padding: var(--sc-s-1) var(--sc-s-2);
    font-size: var(--sc-fs-sm);
  }
  .head {
    padding: var(--sc-s-1) var(--sc-s-2) 0;
    font-size: var(--sc-fs-sm);
  }
  .hair {
    height: 1px;
    margin: var(--sc-s-1) 0;
    background: var(--sc-line-soft);
  }
  .spin {
    display: inline-flex;
    color: var(--sc-muted);
    animation: spf-spin 1s linear infinite;
  }
  @keyframes spf-spin {
    to {
      transform: rotate(360deg);
    }
  }
  .txlab {
    color: var(--sc-ink-2);
  }
  .tx {
    width: var(--sc-w-col-md);
  }
</style>
