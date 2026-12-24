<!-- Add genome (layouts/genomes-library-mock.md, "Add genome assistant"): a 560 px dialog, × Close (no Cancel), the
     stepper Species · Assembly · Release · Annotation (current semibold with the accent underline; reached ones
     clickable; later ones disabled), from step 2 a muted summary of the choices. Species: search, up to 5 matches (the
     common name muted), "Use '…' as a new species", Taxon ID. Assembly: radio rows under their strain, Other… (Strain,
     New strain + More, Assembly name, GenBank accession with its error, RefSeq accession). Release: radio rows, Other…
     (a VEuPathDB species: its current release; Ensembl and new species: the field only). Annotation: GFF or GTF file,
     URL + Read (Download from VEuPathDB / Ensembl hidden until sclab downloads), the green Gene table line, Name
     (prefilled), a built-in species' standard QC gene sets (ticked). Back, Next, Add genome. State: Assistant in state/genomesPage.svelte.ts. -->
<script lang="ts">
  import { assemblyName, REF_TEXT as T } from '../../references';
  import { genomesPage as pg, type Assistant } from '../../state/genomesPage.svelte';
  import Icon from '../Icon.svelte';

  let { w }: { w: Assistant } = $props();
  let fileInput = $state<HTMLInputElement>();

  function pickFile() {
    const f = fileInput?.files?.[0];
    if (fileInput) fileInput.value = '';
    if (f) void w.chooseFile(f);
  }
</script>

<div class="scrim">
  <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="gn-wiz-title" data-genome-assistant>
    <div class="dhead">
      <h2 id="gn-wiz-title">{T.addGenome}</h2>
      <button type="button" class="icon-btn" data-sc="btn-icon" aria-label={T.close} title={T.close} data-wiz-close onclick={() => (pg.wiz = null)}><Icon name="x" size={16} /></button>
    </div>
    <ol class="stepper" aria-label="Steps" data-wiz-steps>
      {#each w.stepView as st, i (st.label)}
        <li>
          {#if i > 0}<span class="mut" aria-hidden="true">·</span>{/if}
          <button type="button" class="st" class:cur={st.current} aria-current={st.current ? 'step' : undefined} disabled={!st.current && !st.reachable} data-wiz-step={i} onclick={() => !st.current && w.go(i)}>{st.label}</button>
        </li>
      {/each}
    </ol>
    <div class="dbody">
      {#if w.summary}<p class="mut sm" data-wiz-summary>{w.summary}</p>{/if}

      {#if w.step === 0}
        <label class="lab"><span>{T.species}</span>
          <input class="field" data-sc="field" type="search" name="genome-species" placeholder={T.searchSpecies} spellcheck="false" autocomplete="off" value={w.query} oninput={(e) => (w.query = e.currentTarget.value)} />
        </label>
        <div class="opts" role="listbox" aria-label={T.species} data-wiz-species>
          {#each w.matches as o (o.id)}
            <button type="button" role="option" class="opt" class:on={w.sp === o.id} aria-selected={w.sp === o.id} data-wiz-sp={o.id} onclick={() => w.pickSpecies(o.id)}>
              <span class="chk" aria-hidden="true">{#if w.sp === o.id}<Icon name="check" size={14} />{/if}</span>
              <span>{o.name}</span>{#if o.common}<span class="mut">&nbsp;· {o.common}</span>{/if}
            </button>
          {/each}
          {#if w.hasFree}
            <button type="button" role="option" class="opt" class:on={w.sp === 'free' && w.free === w.query.trim()} aria-selected={w.sp === 'free' && w.free === w.query.trim()} data-wiz-free onclick={() => w.pickFree()}>
              <span class="chk" aria-hidden="true"><Icon name={w.sp === 'free' && w.free === w.query.trim() ? 'check' : 'plus'} size={14} /></span>
              <span>{T.newSpecies(w.query.trim())}</span>
            </button>
          {/if}
        </div>
        <label class="lab"><span>{T.taxon} <span class="opt-l">{T.optional}</span></span>
          <input class="field" data-sc="field" type="text" inputmode="numeric" name="genome-taxon" spellcheck="false" autocomplete="off" value={w.taxon} oninput={(e) => (w.taxon = e.currentTarget.value)} />
        </label>
      {:else if w.step === 1}
        <div class="col" role="radiogroup" aria-label={T.colAssembly} data-wiz-assemblies>
          {#each w.groups as g (g.strain)}
            {#if g.strain}<span class="glabel">{g.strain}</span>{/if}
            {#each g.rows as a (a.id)}
              <label class="radio" class:on={w.asm === a.id}>
                <input type="radio" name="gn-assembly" checked={w.asm === a.id} onchange={() => w.pickAsm(a.id)} />
                <span>{assemblyName(a)}</span>{#if a.accession}<span class="mut mono sm">· {a.accession}</span>{/if}<span class="grow"></span>{#if a.refseq_accession}<span class="mut mono sm">{a.refseq_accession}</span>{/if}
              </label>
            {/each}
          {/each}
          <label class="radio" class:on={w.asm === 'other'}>
            <input type="radio" name="gn-assembly" checked={w.asm === 'other'} data-wiz-asm-other onchange={() => w.pickAsm('other')} /><span>{T.other}</span>
          </label>
        </div>
        {#if w.asm === 'other'}
          <div class="other" data-wiz-other>
            <label class="lab"><span>{T.strain} <span class="opt-l">{T.optional}</span></span>
              <select class="field" data-sc="field" name="genome-strain" value={w.o.strain} onchange={(e) => w.setO({ strain: e.currentTarget.value })}>
                <option value="">{T.noStrain}</option>
                {#each w.strains as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
                <option value="new">{T.newStrainOpt}</option>
              </select>
            </label>
            {#if w.o.strain === 'new'}
              <label class="lab"><span>{T.newStrain}</span>
                <input class="field" data-sc="field" type="text" name="genome-strain-new" placeholder="RH" spellcheck="false" autocomplete="off" value={w.o.strainText} oninput={(e) => w.setO({ strainText: e.currentTarget.value })} />
              </label>
              <button type="button" class="more" aria-expanded={w.o.more} onclick={() => w.setO({ more: !w.o.more })}><Icon name={w.o.more ? 'chevron-down' : 'chevron-right'} size={12} />{T.more}</button>
              {#if w.o.more}
                <div class="two">
                  <label class="lab"><span>{T.strainTaxon} <span class="opt-l">{T.optional}</span></span>
                    <input class="field" data-sc="field" type="text" inputmode="numeric" name="genome-strain-taxon" spellcheck="false" autocomplete="off" value={w.o.taxon} oninput={(e) => w.setO({ taxon: e.currentTarget.value })} />
                  </label>
                  <label class="lab"><span>{T.aliases} <span class="opt-l">{T.optional}</span></span>
                    <input class="field" data-sc="field" type="text" name="genome-strain-aliases" placeholder="RH-88" spellcheck="false" autocomplete="off" value={w.o.aliases} oninput={(e) => w.setO({ aliases: e.currentTarget.value })} />
                  </label>
                </div>
              {/if}
            {/if}
            <label class="lab"><span>{T.assemblyName}</span>
              <input class="field" data-sc="field" type="text" name="genome-assembly" placeholder="TGA4" spellcheck="false" autocomplete="off" value={w.o.name} oninput={(e) => w.setO({ name: e.currentTarget.value })} />
            </label>
            <div class="two">
              <label class="lab"><span>{T.genbank}</span>
                <input class="field mono" class:bad={!!w.gcaError} data-sc="field" type="text" name="genome-genbank" placeholder="GCA_000006565.2" spellcheck="false" autocomplete="off" aria-invalid={!!w.gcaError} value={w.o.gca} oninput={(e) => w.setO({ gca: e.currentTarget.value })} />
                {#if w.gcaError}<span class="err" role="alert" data-wiz-gca-error>{w.gcaError}</span>{/if}
              </label>
              <label class="lab"><span>{T.refseq} <span class="opt-l">{T.optional}</span></span>
                <input class="field mono" class:bad={!!w.gcfError} data-sc="field" type="text" name="genome-refseq" placeholder="GCF_000006565.2" spellcheck="false" autocomplete="off" aria-invalid={!!w.gcfError} value={w.o.gcf} oninput={(e) => w.setO({ gcf: e.currentTarget.value })} />
                {#if w.gcfError}<span class="err" role="alert">{w.gcfError}</span>{/if}
              </label>
            </div>
          </div>
        {/if}
      {:else if w.step === 2}
        {#if w.releases.length}
          <div class="col" role="radiogroup" aria-label={T.release} data-wiz-releases>
            {#each w.releases as r (r)}
              <label class="radio" class:on={w.rel === r}><input type="radio" name="gn-release" checked={w.rel === r} onchange={() => w.pickRel(r)} /><span>{r}</span></label>
            {/each}
            <label class="radio" class:on={w.rel === 'other'}><input type="radio" name="gn-release" checked={w.rel === 'other'} onchange={() => w.pickRel('other')} /><span>{T.other}</span></label>
          </div>
        {/if}
        {#if w.showRelText}
          <label class="lab"><span>{T.release}</span>
            <input class="field" data-sc="field" type="text" name="genome-release" placeholder={w.releasePlaceholder} spellcheck="false" autocomplete="off" value={w.relText} oninput={(e) => w.setRelText(e.currentTarget.value)} />
          </label>
        {/if}
      {:else}
        <div class="col" role="radiogroup" aria-label={T.annotation} data-wiz-annotation>
          {#each w.annKinds as k (k.kind)}
            <div class="abox" class:on={w.ann === k.kind} class:dis={k.disabled} data-wiz-ann={k.kind}>
              <label class="ainner"><input type="radio" name="gn-annotation" checked={w.ann === k.kind} disabled={k.disabled} onchange={() => w.setAnn(k.kind)} /><span>{k.label}</span></label>
              {#if w.ann === k.kind && k.kind === 'file'}
                <div class="asub">
                  <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled={w.busy} data-wiz-choose onclick={() => fileInput?.click()}>{T.chooseFile}</button>
                  <span class="mut mono sm" data-wiz-file>{w.fileName || T.noFile}</span>
                </div>
              {:else if w.ann === k.kind && k.kind === 'url'}
                <div class="asub">
                  <input class="field sm" data-sc="field" type="url" name="genome-annotation-url" aria-label={T.url} placeholder="https://…/annotation.gtf.gz" spellcheck="false" autocomplete="off" value={w.url} oninput={(e) => (w.url = e.currentTarget.value)} />
                  <button type="button" class="btn btn-sm" data-sc="btn-secondary" disabled={!w.url.trim() || w.busy} data-wiz-read onclick={() => void w.readUrl()}>{T.read}</button>
                </div>
              {/if}
            </div>
          {/each}
        </div>
        <input bind:this={fileInput} class="hidden" type="file" name="genome-annotation-file" accept=".gff,.gff3,.gtf,.gz" onchange={pickFile} />
        {#if w.busy}<p class="mut sm" role="status" data-wiz-reading><Icon name="loader-circle" size={14} spin /> {T.reading}</p>{/if}
        {#if w.error}<p class="err" role="alert" data-wiz-error>{w.error}</p>{/if}
        {#if w.read}
          <div class="readline" role="status" data-wiz-read-line><Icon name="circle-check" size={16} /><span>{T.readLine(w.read.genes, w.read.example)}</span></div>
        {/if}
        <label class="lab"><span>{T.name}</span>
          <input class="field" data-sc="field" type="text" name="genome-name" spellcheck="false" autocomplete="off" value={w.name} oninput={(e) => w.setName(e.currentTarget.value)} />
        </label>
        {#if w.qcSets.length}
          <div class="lab" role="group" aria-labelledby="gn-wiz-qc" data-wiz-qc>
            <span id="gn-wiz-qc">{T.qcSets}</span>
            <div class="checks">
              {#each w.qcSets as q (q.name)}
                <label class="check"><input type="checkbox" name="genome-qc-{q.name.toLowerCase()}" checked={q.on} data-wiz-qc-set={q.name} onchange={() => w.toggleQc(q.name)} /><span>{q.name}</span></label>
              {/each}
            </div>
          </div>
        {/if}
      {/if}
    </div>
    <div class="dfoot">
      {#if w.step > 0}<button type="button" class="btn" data-sc="btn-secondary" data-wiz-back onclick={() => w.back()}>{T.back}</button>{/if}
      {#if w.step < 3}
        <button type="button" class="btn" data-sc="btn-primary" disabled={!w.valid(w.step)} data-wiz-next onclick={() => w.next()}>{T.next}</button>
      {:else}
        <button type="button" class="btn" data-sc="btn-primary" disabled={!w.valid(3)} data-wiz-add onclick={() => void pg.addFromWizard()}>{T.addGenome}</button>
      {/if}
    </div>
  </div>
</div>

<style>
  .btn-sm {
    font-size: var(--sc-fs-sm);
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
    width: 560px;
    max-width: calc(100vw - 32px);
    max-height: calc(100vh - 112px);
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
  h2 {
    flex: 1 1 auto;
    margin: 0;
    font-size: var(--sc-fs-lg);
    font-weight: var(--sc-fw-semibold);
  }
  .stepper {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--sc-s-1);
    margin: 0;
    padding: var(--sc-s-2) var(--sc-s-4);
    list-style: none;
    border-bottom: 1px solid var(--sc-line-soft);
    font-size: var(--sc-fs-sm);
  }
  .stepper li {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
  }
  .st {
    padding: 2px var(--sc-s-1);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink-2);
    font: inherit;
    cursor: pointer;
  }
  .st.cur {
    color: var(--sc-ink);
    font-weight: var(--sc-fw-semibold);
    box-shadow: inset 0 -2px 0 var(--sc-accent);
    cursor: default;
  }
  .st:disabled {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .dbody {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
    padding: var(--sc-s-4);
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .dfoot {
    display: flex;
    justify-content: flex-end;
    gap: var(--sc-s-2);
    padding: var(--sc-s-3) var(--sc-s-4);
    border-top: 1px solid var(--sc-line-soft);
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
  .grow {
    flex: 1 1 auto;
  }
  .hidden {
    display: none;
  }
  .lab {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    font-weight: var(--sc-fw-medium);
  }
  .checks {
    display: flex;
    flex-wrap: wrap;
    gap: var(--sc-s-4);
  }
  .check {
    display: inline-flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-sm);
    font-weight: var(--sc-fw-regular);
    cursor: pointer;
  }
  .opt-l {
    color: var(--sc-muted);
    font-weight: var(--sc-fw-regular);
    font-size: var(--sc-fs-sm);
  }
  .opts {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: var(--sc-s-1);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
  }
  .opt {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: 32px;
    padding: 0 var(--sc-s-2);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .opt.on {
    background: var(--sc-row-selected);
  }
  .opt:hover:not(.on) {
    background: var(--sc-surface-2);
  }
  .chk {
    display: inline-flex;
    width: 16px;
    justify-content: center;
    color: var(--sc-accent-ink);
  }
  .col {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .glabel {
    margin-top: var(--sc-s-1);
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
  }
  .radio,
  .abox {
    box-sizing: border-box;
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
  }
  .radio {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: 36px;
    padding: 0 var(--sc-s-3);
    cursor: pointer;
  }
  .abox {
    padding: 0 var(--sc-s-3);
  }
  .radio.on,
  .abox.on {
    border-color: var(--sc-accent);
    background: var(--sc-accent-soft);
  }
  .abox.dis {
    color: var(--sc-faint);
  }
  .ainner {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: 34px;
    cursor: pointer;
  }
  .abox.dis .ainner {
    cursor: not-allowed;
  }
  input[type='radio'] {
    margin: 0;
    width: 16px;
    height: 16px;
    accent-color: var(--sc-ink);
  }
  .asub {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: 0 0 var(--sc-s-2) 24px;
  }
  .field.sm {
    flex: 1 1 auto;
    height: var(--sc-h-sm);
    font-size: var(--sc-fs-sm);
  }
  .other {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    padding: var(--sc-s-3);
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface-2);
  }
  .more {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    align-self: flex-start;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-muted);
    font: inherit;
    font-size: var(--sc-fs-sm);
    cursor: pointer;
  }
  .two {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: var(--sc-s-3);
    align-items: start;
  }
  .bad {
    border-color: var(--sc-danger);
  }
  .err {
    color: var(--sc-danger-ink);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
  }
  .readline {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    padding: var(--sc-s-2) var(--sc-s-3);
    border-radius: var(--sc-r-md);
    background: var(--sc-ok-soft);
    color: var(--sc-ok-ink);
    font-size: var(--sc-fs-sm);
  }
</style>
