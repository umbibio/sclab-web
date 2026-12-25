<!-- An entry's form (docs/contracts/genomes.md §4, replaced): Organism (Name, NCBI taxon ID + "Look up ↗"; no
     taxon: the muted hint), Genome (Organism, Name, Strain, Accession, Aliases as chips, Source, the Gene ID patterns table: Starts with /
     Regex, Label, the live count, ⋯ with "Use a regex" and "Remove"; "Then a digit"; "Add pattern"; the test line;
     "More options" with "Build name pattern" (derived from the name and aliases until typed) and "Species-wide IDs";
     sclab's own error of the entry), Annotation release (Genome, Release, Date, Source, URL, Gene table with "From
     GFF/GTF…"). The details panel saves on blur (`onsave`); the Add genome… dialog saves on Add. Built-ins: read-only. -->
<script lang="ts">
  import { GENOME_SOURCES, GENOMES_TEXT as T, taxonUrl } from '../../genomes';
  import { geneInfoUi } from '../../state/geneInfo.svelte';
  import { genomeStore, patternCounts, rowPattern, type GenomeDraft } from '../../state/genomes.svelte';
  import { firstTerm } from '../../glossary';
  import { glossaryHover } from '../../state/glossary.svelte';
  import FileField from '../files/FileField.svelte';
  import Icon from '../Icon.svelte';

  let { d, readonly = false, onsave = () => {} }: { d: GenomeDraft; readonly?: boolean; onsave?: () => void } = $props();

  const uid = $derived(`gf-${(d.id || 'new').replace(/[^A-Za-z0-9_-]/g, '_')}`);
  const reg = $derived(genomeStore.reg);
  const ds = $derived(patternCounts.datasetName);
  const all = $derived(d.section === 'genomes' && ds ? patternCounts.get(d.patterns) : null);
  const blur = () => {
    if (!readonly) onsave();
  };
  function aliasKey(e: KeyboardEvent) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      d.addAlias();
      blur();
    } else if (e.key === 'Backspace' && !d.aliasText && d.aliases.length) {
      d.removeAlias(d.aliases[d.aliases.length - 1]);
      blur();
    }
  }
</script>

{#snippet text(name: string, label: string, value: string, set: (v: string) => void, opts: { mono?: boolean; placeholder?: string; type?: string; error?: string; hint?: string; term?: string } = {})}
  <div class="row" data-gf={name}>
    <label for="{uid}-{name}"><span use:glossaryHover={firstTerm(opts.term ?? label)}>{label}</span></label>
    <input
      id="{uid}-{name}"
      name="genome-{name}"
      class="field"
      class:mono={opts.mono}
      data-sc="field"
      type={opts.type ?? 'text'}
      spellcheck="false"
      autocomplete="off"
      {readonly}
      placeholder={opts.placeholder}
      aria-invalid={!!opts.error}
      {value}
      oninput={(e) => set(e.currentTarget.value)}
      onblur={blur}
    />
    {#if opts.error}<span class="err" role="alert" data-gf-error={name}>{opts.error}</span>{:else if opts.hint}<span class="hint" data-gf-hint={name}>{opts.hint}</span>{/if}
  </div>
{/snippet}

<div class="form" data-genome-form={d.section}>
  {#if d.section === 'organisms'}
    {@render text('name', T.name, d.name, (v) => (d.name = v), { placeholder: 'Toxoplasma gondii', error: d.triedEmpty && !d.name.trim() ? T.nameRequired : '' })}
    <div class="row" data-gf="taxon">
      <label for="{uid}-taxon"><span use:glossaryHover={firstTerm('taxon ID')}>{T.taxon}</span></label>
      <span class="inline">
        <input id="{uid}-taxon" name="genome-taxon" class="field mono" data-sc="field" inputmode="numeric" spellcheck="false" autocomplete="off" {readonly} aria-invalid={!!d.taxonError} value={d.taxon} oninput={(e) => (d.taxon = e.currentTarget.value)} onblur={blur} />
        <a class="link" data-sc="link" href={taxonUrl(d.taxon.trim(), d.name)} target="_blank" rel="noopener noreferrer" data-gf-lookup>{T.lookUp}</a>
      </span>
      {#if d.taxonError}<span class="err" role="alert" data-gf-error="taxon">{d.taxonError}</span>{:else if !d.taxon.trim()}<span class="hint" data-gf-hint="taxon">{T.noTaxon}</span>{/if}
    </div>
  {:else if d.section === 'genomes'}
    <div class="row" data-gf="organism">
      <label for="{uid}-organism">{T.organism}</label>
      <select id="{uid}-organism" name="genome-organism" class="field" data-sc="field" disabled={readonly} value={d.organism} onchange={(e) => (d.setOrganism(e.currentTarget.value), blur())}>
        {#each reg.organisms as o (o.id)}<option value={o.id}>{o.name}</option>{/each}
      </select>
    </div>
    {@render text('name', T.name, d.name, (v) => (d.name = v), { placeholder: 'ME49', error: d.triedEmpty && !d.name.trim() ? T.nameRequired : '' })}
    {#if !d.organismLevel}
      {@const strains = reg.strains.filter((s) => s.organism === d.organism)}
      {#if strains.length || d.strain}
        <div class="row" data-gf="strain">
          <label for="{uid}-strain"><span use:glossaryHover={firstTerm(T.strain)}>{T.strain}</span></label>
          <select id="{uid}-strain" name="genome-strain" class="field" data-sc="field" disabled={readonly} value={d.strain} onchange={(e) => ((d.strain = e.currentTarget.value), blur())}>
            <option value="">{T.noStrain}</option>
            {#each strains as s (s.id)}<option value={s.id}>{s.name}</option>{/each}
          </select>
        </div>
      {/if}
      {@render text('accession', T.accession, d.accession, (v) => (d.accession = v), { mono: true, placeholder: readonly ? '' : 'GCA_000001405.15', error: d.accessionError, term: 'assembly' })}
    {/if}
    <div class="row" data-gf="aliases">
      <label for="{uid}-aliases">{T.aliases}</label>
      <div class="chips" data-sc="field">
        {#each d.aliases as a (a)}
          <span class="chip">
            <span>{a}</span>
            {#if !readonly}<button type="button" class="x" aria-label={T.removeAlias(a)} title={T.removeAlias(a)} onclick={() => (d.removeAlias(a), blur())}><Icon name="x" size={10} /></button>{/if}
          </span>
        {/each}
        {#if !readonly}
          <input id="{uid}-aliases" name="genome-alias" placeholder={T.addAlias} aria-label={T.addAlias} spellcheck="false" autocomplete="off" bind:value={d.aliasText} onkeydown={aliasKey} onblur={() => (d.aliasText.trim() && d.addAlias(), blur())} />
        {/if}
      </div>
    </div>
    <div class="row" data-gf="source">
      <label for="{uid}-source">{T.source}</label>
      <select id="{uid}-source" name="genome-source" class="field" data-sc="field" disabled={readonly} value={d.source} onchange={(e) => ((d.source = e.currentTarget.value), blur())}>
        <option value=""></option>
        {#each GENOME_SOURCES as s (s)}<option value={s}>{s}</option>{/each}
        {#if d.source && !(GENOME_SOURCES as readonly string[]).includes(d.source)}<option value={d.source}>{d.source}</option>{/if}
      </select>
    </div>
    <div class="row" data-gf="patterns">
      <span class="lab" use:glossaryHover={firstTerm('gene ID pattern')}>{T.patterns}</span>
      {#if d.rows.length}
        <table class="pt" data-gf-patterns>
          <thead>
            <tr>
              <th scope="col">{d.rows.every((r) => r.mode === 'regex') ? T.colRegex : T.colStarts}</th>
              <th scope="col">{T.colLabel}</th>
              <th scope="col" class="num"><span class="sr">{T.genes(0)}</span></th>
              <th scope="col"><span class="sr">{T.rowMenu}</span></th>
            </tr>
          </thead>
          <tbody>
            {#each d.rows as r, i (i)}
              {@const err = d.rowError(i)}
              {@const dup = d.rowDuplicate(i)}
              {@const c = ds && r.text.trim() && !err ? patternCounts.get([rowPattern(r)]) : null}
              <tr data-gf-row={i} data-mode={r.mode}>
                <td>
                  <input
                    class="field mono"
                    data-sc="field"
                    name="genome-pattern-{i}"
                    aria-label={r.mode === 'regex' ? T.colRegex : T.colStarts}
                    placeholder={r.mode === 'regex' ? '/…/' : 'TGME49_'}
                    spellcheck="false"
                    autocomplete="off"
                    {readonly}
                    aria-invalid={!!err}
                    value={r.mode === 'regex' ? (/^\/.*\/$/s.test(r.text) ? r.text : `/${r.text}/`) : r.text}
                    oninput={(e) => d.setRow(i, { text: r.mode === 'regex' ? e.currentTarget.value.replace(/^\/|\/$/g, '') : e.currentTarget.value })}
                    onblur={blur}
                  />
                </td>
                <td><input class="field" data-sc="field" name="genome-pattern-label-{i}" aria-label={T.colLabel} placeholder="ME49 genes" spellcheck="false" autocomplete="off" {readonly} value={r.label} oninput={(e) => d.setRow(i, { label: e.currentTarget.value })} onblur={blur} /></td>
                <td class="num mut sc-num" data-gf-count={i}>{c ? T.genes(c.matched) : ''}</td>
                <td class="rel">
                  {#if !readonly}
                    <button type="button" class="icon" data-sc="btn-icon" aria-label={T.rowMenu} title={T.rowMenu} aria-haspopup="menu" aria-expanded={d.rowMenu === i} onclick={() => (d.rowMenu = d.rowMenu === i ? -1 : i)}><Icon name="ellipsis" size={14} /></button>
                    {#if d.rowMenu === i}
                      <div class="menu" role="menu" aria-label={T.rowMenu}>
                        <button type="button" role="menuitem" onclick={() => (d.toggleRegex(i), blur())}>{r.mode === 'regex' ? T.usePrefix : T.useRegex}</button>
                        <button type="button" role="menuitem" onclick={() => (d.removeRow(i), blur())}>{T.remove}</button>
                      </div>
                    {/if}
                  {/if}
                </td>
              </tr>
              {#if err}
                <tr><td colspan="4"><span class="err" role="alert" data-gf-row-error={i}>{err}</span></td></tr>
              {:else if dup}
                <tr><td colspan="4"><span class="amber" data-gf-row-dup={i}>{dup}</span></td></tr>
              {/if}
            {/each}
          </tbody>
        </table>
        {#if d.rows.some((r) => r.mode === 'prefix')}<span class="hint" data-gf-prefix-hint>{T.prefixHint}</span>{/if}
      {/if}
      {#if !readonly}<button type="button" class="link" data-sc="link" data-gf-add-pattern onclick={() => d.addRow()}>{T.addPattern}</button>{/if}
      <span class="hint" data-gf-test>
        {#if !ds}{T.openToTest}{:else if all}{T.matches(all.matched, all.total, ds)}{/if}
      </span>
    </div>
    <details class="more" open={d.moreOpen} ontoggle={(e) => (d.moreOpen = (e.currentTarget as HTMLDetailsElement).open)} data-gf-more>
      <summary>{T.moreOptions}</summary>
      {@render text('build', T.buildPattern, d.build, (v) => d.setBuild(v), { mono: true, error: d.buildError, hint: T.buildHint })}
      <div class="row" data-gf="organism-level">
        <label class="check"><input type="checkbox" name="genome-organism-level" disabled={readonly} checked={d.organismLevel} onchange={(e) => ((d.organismLevel = e.currentTarget.checked), blur())} /> {T.speciesWide}</label>
        <span class="hint">{T.speciesWideHint}</span>
      </div>
    </details>
  {:else}
    <div class="row" data-gf="genome">
      <label for="{uid}-genome">{T.genome}</label>
      <select id="{uid}-genome" name="genome-genome" class="field" data-sc="field" disabled={readonly} value={d.genome} onchange={(e) => ((d.genome = e.currentTarget.value), blur())}>
        {#each reg.genomes as g (g.id)}<option value={g.id}>{g.name} · {g.organism_name}</option>{/each}
      </select>
    </div>
    {@render text('release', T.release, d.release, (v) => (d.release = v), { placeholder: 'ToxoDB 68', error: d.triedEmpty && !d.release.trim() ? T.releaseRequired : '' })}
    {@render text('date', T.date, d.date, (v) => (d.date = v), { type: 'date' })}
    {@render text('source', T.source, d.source, (v) => (d.source = v))}
    {@render text('url', T.url, d.url, (v) => (d.url = v), { type: 'url' })}
    <div class="row" data-gf="table">
      {#if readonly}
        <span class="lab">{T.geneTable}</span>
        <span class="mono">{d.table}</span>
      {:else}
        <FileField step="genomes" param={uid} label={T.geneTable} kind="gene_table" value={d.table || null} onchange={(p) => ((d.table = p), blur())} />
        <button type="button" class="link" data-sc="link" data-gf-from-gff onclick={() => geneInfoUi.openMake(null, false, (p) => ((d.table = p), blur()))}>{T.fromGffShort}</button>
      {/if}
    </div>
  {/if}
  {#if d.pyError}<span class="err" role="alert" data-gf-error="entry">{d.pyError}</span>{/if}
</div>

<style>
  .form {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    font-size: var(--sc-fs-sm);
  }
  .row {
    display: flex;
    flex-direction: column;
    gap: 4px;
    position: relative;
  }
  label,
  .lab {
    color: var(--sc-muted);
    font-size: 12px;
  }
  .field {
    width: 100%;
  }
  .mono {
    font-family: var(--sc-font-mono, monospace);
  }
  .inline {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .inline .field {
    flex: 1 1 auto;
  }
  .inline a {
    white-space: nowrap;
  }
  .err {
    color: var(--sc-danger);
    font-size: 12px;
  }
  .amber {
    color: var(--sc-warn-ink);
    font-size: 12px;
  }
  .hint,
  .mut {
    color: var(--sc-muted);
    font-size: 12px;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    padding: 4px;
  }
  .chips input {
    flex: 1 1 80px;
    min-width: 60px;
    border: 0;
    outline: 0;
    background: transparent;
    color: inherit;
    font: inherit;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 1px 6px;
    border: 1px solid var(--sc-line);
    border-radius: 999px;
    font-size: 12px;
  }
  .x,
  .icon {
    display: inline-flex;
    padding: 2px;
    border: 0;
    background: transparent;
    color: var(--sc-muted);
    cursor: pointer;
  }
  .pt {
    width: 100%;
    border-collapse: collapse;
  }
  .pt th {
    color: var(--sc-muted);
    font-size: 11px;
    font-weight: normal;
    text-align: left;
  }
  .pt td {
    padding: 2px 2px 2px 0;
    vertical-align: middle;
  }
  .num {
    text-align: right;
    white-space: nowrap;
  }
  .rel {
    position: relative;
  }
  .menu {
    position: absolute;
    right: 0;
    top: 100%;
    z-index: 5;
    display: flex;
    flex-direction: column;
    min-width: 140px;
    padding: 4px;
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-md);
    background: var(--sc-surface);
    box-shadow: var(--sc-shadow-2);
  }
  .menu button {
    padding: 4px 8px;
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
  .check {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: inherit;
    font-size: var(--sc-fs-sm);
  }
  .more summary {
    color: var(--sc-muted);
    font-size: 12px;
    cursor: pointer;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
</style>
