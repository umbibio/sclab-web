<!-- The dataset view's Info tab (docs/contracts/datasets-page.md; labels left 180 px, fields right, max 760 px; edits save
     on change): "Differs from the raw source · Update source · Keep", Sample › Species in sample (species + strain
     rows), Alignment › Reference (the library's references, the genomes in it) and Gene info (read only: GeneInfoRow),
     Description (Title, Description,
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
  import { componentView, datasetLine, refSummary } from '../../references';
  import { ui } from '../../state/ui.svelte';
  import Icon from '../Icon.svelte';
  import InfoChip from './InfoChip.svelte';
  import GeneInfoRow from './GeneInfoRow.svelte';
  import { dataset } from '../../state/dataset.svelte';
  import { latestByGenome } from '../../state/geneInfoRecords';

  let { row }: { row: DsRow } = $props();
  /** + Add species: a new row's select, saved once a species is chosen */
  let adding = $state(false);

  // strings of the Info tab (Mockups datasets-page-mock.md, "Info tab")
  const S = {
    sample: 'Sample',
    species: 'Species in sample',
    chooseSpecies: 'Choose species',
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
  type Sp = { organism: string; strain: string };
  const species = $derived<Sp[]>(Array.isArray(info.organisms) ? (info.organisms as Sp[]).map((o) => ({ organism: String(o.organism ?? ''), strain: String(o.strain ?? '') })) : []);
  const orgName = (id: string) => reg.organisms.find((o) => o.id === id)?.name ?? id;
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
  const setSpecies = (list: Sp[]) => save({ organisms: list.length ? list.map((s) => (s.strain ? s : { organism: s.organism })) : null });
  function editSp(i: number, part: keyof Sp, v: string) {
    const list = species.map((s) => ({ ...s }));
    list[i] = { ...list[i], [part]: v, ...(part === 'organism' ? { strain: '' } : {}) };
    void setSpecies(list.filter((s) => s.organism));
  }
  const strainsOf = (org: string) => reg.strains.filter((s) => s.organism === org);
  /** CELLxGENE's organism: uns organism + organism_ontology_term_id */
  const cxgOrg = $derived(typeof info.organism === 'string' ? info.organism : '');
  function setCxg(id: string) {
    const o = reg.organisms.find((x) => x.id === id);
    void save({ organism: o?.name ?? null, organism_ontology_term_id: o?.taxon_id ? `NCBITaxon:${o.taxon_id}` : null });
  }
</script>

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

<div class="form" data-dsv-info>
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
        {#each species as s, i (i)}
          <div class="sprow">
            <select class="field" data-sc="field" name="species-{i}" aria-label={S.species} value={s.organism} onchange={(e) => editSp(i, 'organism', e.currentTarget.value)}>
              <option value="">{S.chooseSpecies}</option>
              {#each reg.organisms as o (o.id)}<option value={o.id}>{o.name}</option>{/each}
              {#if s.organism && !reg.organisms.some((o) => o.id === s.organism)}<option value={s.organism}>{s.organism}</option>{/if}
            </select>
            <input class="field" data-sc="field" type="text" name="strain-{i}" list="dsi-strains-{i}" placeholder={S.strain} aria-label={S.strain} value={s.strain} onchange={(e) => editSp(i, 'strain', e.currentTarget.value.trim())} />
            <datalist id="dsi-strains-{i}">{#each strainsOf(s.organism) as st (st.id)}<option value={st.name}></option>{/each}</datalist>
            <button type="button" class="x" aria-label={S.removeSp(orgName(s.organism))} title={S.removeSp(orgName(s.organism))} onclick={() => { const was = species.map((x) => ({ ...x })); dp.removeSpecies(row, s.organism, orgName(s.organism), () => setSpecies(species.filter((_, j) => j !== i)), () => setSpecies(was)); }}><Icon name="x" size={14} /></button>
          </div>
        {/each}
        {#if adding}
          <div class="sprow">
            <select class="field" data-sc="field" name="species-new" aria-label={S.species} value="" onchange={(e) => ((adding = false), void setSpecies([...species, { organism: e.currentTarget.value, strain: '' }].filter((x) => x.organism)))}>
              <option value="">{S.chooseSpecies}</option>
              {#each reg.organisms.filter((o) => !species.some((x) => x.organism === o.id)) as o (o.id)}<option value={o.id}>{o.name}</option>{/each}
            </select>
          </div>
        {:else}
          <button type="button" class="link" data-sc="link" onclick={() => (adding = true)}>{S.addSpecies}</button>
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
</style>
