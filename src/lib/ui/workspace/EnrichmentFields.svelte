<!-- Enrichment's fields (sclab's enrichment step; enrichment-mock.md "Enrichment"; StepPanel renders them instead of the
     generic ones): Method ORA | GSEA; Genes from DE result | Gene lists (off under GSEA: "GSEA needs a ranked DE
     result"); a DE result, its Contrasts and (ORA) Direction; or Lists (the reference's own sets) and Paste genes with
     the found count; Collections of the reference (GO, custom sets), or the note; ORA's cut-offs and Test, GSEA's Rank by,
     Permutations, Seed; Set size; Significance (q); More options (Ontology file, Name). Field errors amber under the field;
     the values go to sclab once they read right. State: state/geneSetSteps.svelte.ts. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { PanelState, ParamSchema } from '../../backend';
  import { GENES_TEXT } from '../../timeGenes';
  import { dataset } from '../../state/dataset.svelte';
  import { fileParamField } from '../../files';
  import { contrastLabel, deLabel, nonnegErr, permErr, probErr, seedErr, sizeErr, EN_TEXT as T, GS_TEXT } from '../../geneSetSteps';
  import { plural } from '../../references';
  import { MATCH_PARAM, MATCH_TEXT } from '../../matchOn';
  import { dsInfo } from '../../state/datasetInfo.svelte';
  import { enrichUi, refContext } from '../../state/geneSetSteps.svelte';
  import { results } from '../../state/results.svelte';
  import { steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import FileField from '../files/FileField.svelte';
  import CheckGroups from './CheckGroups.svelte';
  import StepMatchOn from './StepMatchOn.svelte';

  let { key, panel, values, locked }: { key: string; panel: PanelState; values: Record<string, unknown>; locked: boolean } = $props();

  $effect(() => void dsInfo.ensure());
  const ctx = $derived(refContext());
  const s = $derived(enrichUi.of(key));
  const method = $derived(enrichUi.method(key));
  const gsea = $derived(method === 'gsea');
  const fromDe = $derived(enrichUi.fromDe(key));
  const ps = $derived(panel.params);
  const val = (k: string) => values[k] ?? ps[k]?.value;

  // DE result: sclab's choices, labelled as the results list does ("DE · leiden · 3 groups vs rest")
  const deOpts = $derived((ps.de_key?.options ?? []).map(([l, v]) => {
    const r = results.list.find((x) => x.kind === 'de' && x.key === String(v));
    return { v: String(v), label: r ? deLabel(r) : String(l) };
  }));
  const deInfo = $derived(results.list.find((x) => x.kind === 'de' && x.key === String(val('de_key') ?? '')));
  const groupKey = $derived(String(deInfo?.params.group_key ?? deInfo?.params.groupby ?? ''));
  const contrasts = $derived(enrichUi.contrastOptions(key));
  const cOn = $derived(enrichUi.contrastsOn(key));

  const listGroups = $derived(enrichUi.listSets(ctx));
  const listAll = $derived(listGroups.flatMap((g) => g.sets));
  /** Lists › Tags: the dataset's gene tags ("Periodic genes · 412"), after the reference's sets */
  const tagRows = $derived(enrichUi.tagRows(key));
  // the column "Match on" resolves to, once the panel has counted the genes
  const matchKey = $derived(panel.match_on?.total ? String(panel.params[MATCH_PARAM]?.value ?? null) : '');
  // a split or another "Match on" since changes what they match (rematch)
  $effect(() => {
    void matchKey;
    void dataset.summary?.gene_tags;
    void dataset.summary?.history.length;
    untrack(() => void enrichUi.rematch(key));
  });
  const collGroups = $derived(enrichUi.collections(ctx));
  const collAll = $derived(collGroups.flatMap((g) => g.items));
  // the collections follow the library and the reference: staged and sent when the choice changes
  $effect(() => {
    void collAll;
    void enrichUi.applyColl(key);
  });
  // the stubs were lost on the Python side (a restart): stage them again
  $effect(() => {
    if (panel.error && /not staged/i.test(panel.error)) void enrichUi.applyColl(key, true);
  });

  const errs = $derived({
    padj: probErr(s.raw.padj),
    logfc: nonnegErr(s.raw.logfc),
    nperm: permErr(s.raw.nperm),
    seed: seedErr(s.raw.seed),
    size: sizeErr(s.raw.min, s.raw.max),
    alpha: probErr(s.raw.alpha),
  });
  const moreN = $derived((val('ontology_path') ? 1 : 0) + (String(values.name ?? '').trim() ? 1 : 0));
  const ontoP = $derived(steps.schema(key)?.params.find((p: ParamSchema) => p.name === 'ontology_path'));
  const ontoF = $derived(ontoP ? fileParamField(ontoP) : null);
  const noteColl = $derived(
    !ctx
      ? { text: GS_TEXT.noRef, link: GS_TEXT.openGenomes, onlink: () => ui.goto('genomes') }
      : !collAll.length
        ? { text: T.noColl(ctx.ref.name), link: GS_TEXT.openGenomes, onlink: () => ui.goto('genomes') }
        : null,
  );
</script>

{#snippet seg(id: string, label: string, opts: [string, string][], cur: string, set: (v: string) => void, off: Record<string, string> = {})}
  <div class="fld">
    <span class="lbl" id={id}>{label}</span>
    <div class="seg" role="radiogroup" aria-labelledby={id} style="grid-template-columns: repeat({opts.length}, minmax(max-content, 1fr))">
      {#each opts as [v, l] (v)}
        <button
          type="button"
          role="radio"
          data-sc="seg"
          class:on={cur === v}
          aria-checked={cur === v}
          aria-disabled={!!off[v] || locked}
          title={off[v] || l}
          onclick={() => !off[v] && !locked && set(v)}>{l}</button
        >
      {/each}
    </div>
  </div>
{/snippet}

{#snippet numf(k: 'padj' | 'logfc' | 'nperm' | 'seed' | 'alpha', label: string, err: string, hint = '')}
  <div class="fld">
    <span class="lbl" id="p-{key}-{k}">{label}</span>
    <input
      class="field num"
      class:bad={!!err}
      data-sc="field"
      type="text"
      inputmode="decimal"
      name="p-{key}-{k}"
      aria-labelledby="p-{key}-{k}"
      aria-invalid={!!err}
      value={s.raw[k]}
      disabled={locked}
      oninput={(e) => enrichUi.setRaw(key, k, e.currentTarget.value)}
    />
    {#if err}<span class="err" role="alert">{err}</span>{/if}
    {#if hint}<span class="hint">{hint}</span>{/if}
  </div>
{/snippet}

<div class="en">
  {@render seg(`p-${key}-method`, T.method, T.methods, method, (v) => enrichUi.setMethod(key, v))}
  {@render seg(`p-${key}-from`, T.from, [['de', T.fromDe], ['lists', T.fromLists]], fromDe ? 'de' : 'lists', (v) => enrichUi.setFrom(key, v as 'de' | 'lists'), gsea ? { lists: T.gseaLists } : {})}

  {#if fromDe}
    {#if deOpts.length}
      <div class="fld">
        <span class="lbl" id="p-{key}-de">{T.deResult}</span>
        <select class="field" data-sc="field" name="p-{key}-de" aria-labelledby="p-{key}-de" value={String(val('de_key') ?? '')} disabled={locked} onchange={(e) => enrichUi.setDe(key, e.currentTarget.value)}>
          {#each deOpts as o (o.v)}<option value={o.v}>{o.label}</option>{/each}
        </select>
      </div>
      <CheckGroups
        id="p-{key}-contrasts"
        label={T.contrasts}
        groups={[{ head: null, rows: contrasts.map((c) => ({ id: c, name: contrastLabel(groupKey, c), on: cOn.includes(c) })) }]}
        {locked}
        ontoggle={(c) => enrichUi.toggleContrast(key, c)}
        onset={(ids, on) => enrichUi.setContrasts(key, ids, on)}
      />
      {#if !gsea}
        {@render seg(`p-${key}-dir`, T.direction, T.directions, String(val('direction') ?? 'both'), (v) => steps.setValue(key, 'direction', v))}
      {/if}
    {/if}
  {:else}
    <CheckGroups
      id="p-{key}-lists"
      label={T.lists}
      count={GS_TEXT.of(listAll.filter((x) => s.lists[x.id]).length + tagRows.filter((t) => t.on).length, listAll.length + tagRows.length)}
      groups={[
        ...listGroups.map((g) => ({ head: g.comp.head, rows: g.sets.map((x) => ({ id: x.id, name: x.name, meta: plural(x.genes.length, 'gene'), on: !!s.lists[x.id] })) })),
        ...(tagRows.length ? [{ head: GENES_TEXT.tags, rows: tagRows.map((t) => ({ id: t.id, name: t.name, meta: plural(t.n, 'gene'), on: t.on, disabled: !t.n && !t.on })) }] : []),
      ]}
      {locked}
      ontoggle={(id) => enrichUi.toggleList(key, id)}
      onset={(ids, on) => enrichUi.setLists(key, ids, on)}
      hint={listAll.length ? T.listsHint : ''}
    />
    <div class="fld">
      <div class="lrow"><span class="lbl" id="p-{key}-paste">{T.paste}</span><span class="lmeta">{T.optional}</span></div>
      <textarea
        class="field area"
        data-sc="field"
        name="p-{key}-paste"
        rows="5"
        spellcheck="false"
        aria-labelledby="p-{key}-paste"
        placeholder={T.pastePh}
        value={s.paste}
        disabled={locked}
        oninput={(e) => enrichUi.setPaste(key, e.currentTarget.value)}
      ></textarea>
      {#if s.found && s.found.n > 0}<span class="hint" class:warnt={s.found.found < s.found.n} role="status">{T.found(s.found.found, s.found.n) + MATCH_TEXT.on(s.found.key)}</span>{/if}
    </div>
  {/if}

  <CheckGroups
    id="p-{key}-coll"
    label={T.collections}
    count={GS_TEXT.of(collAll.filter((c) => enrichUi.collOn(key, c)).length, collAll.length)}
    groups={collGroups.map((g) => ({ head: g.comp.head, rows: g.items.map((c) => ({ id: c.id, name: c.name, meta: plural(c.size, c.terms ? 'term' : 'gene'), on: enrichUi.collOn(key, c) })) }))}
    {locked}
    ontoggle={(id) => {
      const c = collAll.find((x) => x.id === id);
      if (c) enrichUi.toggleColl(key, c);
    }}
    onset={(ids, on) => enrichUi.setColls(key, ids, on)}
    note={noteColl}
  />

  <StepMatchOn {key} {panel} {values} {locked} />

  {#if !gsea}
    {#if fromDe}
      {@render numf('padj', T.padj, errs.padj)}
      {@render numf('logfc', T.logfc, errs.logfc)}
    {/if}
    {@render seg(`p-${key}-test`, T.test, T.tests, String(val('alternative') ?? 'greater'), (v) => steps.setValue(key, 'alternative', v))}
  {:else}
    {@render seg(`p-${key}-rank`, T.rankBy, T.ranks, String(val('rank_by') ?? 'signed_p'), (v) => steps.setValue(key, 'rank_by', v))}
    {@render numf('nperm', T.nperm, errs.nperm)}
    {@render numf('seed', T.seed, errs.seed)}
  {/if}

  <div class="fld">
    <span class="lbl">{T.size}</span>
    <div class="range">
      <span class="rl">{T.min}</span>
      <input class="field rng" class:bad={!!errs.size} data-sc="field" type="text" inputmode="numeric" name="p-{key}-min" aria-label={T.minAria} aria-invalid={!!errs.size} value={s.raw.min} disabled={locked} oninput={(e) => enrichUi.setRaw(key, 'min', e.currentTarget.value)} />
      <span class="rl" aria-hidden="true">–</span>
      <span class="rl">{T.max}</span>
      <input class="field rng" class:bad={!!errs.size} data-sc="field" type="text" inputmode="numeric" name="p-{key}-max" aria-label={T.maxAria} aria-invalid={!!errs.size} placeholder="No limit" value={s.raw.max} disabled={locked} oninput={(e) => enrichUi.setRaw(key, 'max', e.currentTarget.value)} />
    </div>
    {#if errs.size}<span class="err" role="alert">{errs.size}</span>{/if}
    <span class="hint">{T.sizeHint}</span>
  </div>

  {@render numf('alpha', T.alpha, errs.alpha, T.alphaHint)}

  <div class="more">
    <button type="button" class="btn btn-sm morebtn" data-sc="btn-ghost" aria-expanded={s.more} onclick={() => enrichUi.toggleMore(key)}>
      <svg class="chev" class:open={s.more} viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      <span>{T.more}</span>
      {#if moreN}<span class="lmeta">{T.moreSet(moreN)}</span>{/if}
    </button>
    {#if s.more}
      {#if ontoP && ontoF}
        <div class="fld">
          {#key key}
            <FileField step={key} param="ontology_path" label={T.ontology} kind={ontoF.kinds} accept={ontoF.accept} takes={ontoF.takes} value={val('ontology_path')} {locked} onchange={(v) => steps.setValue(key, 'ontology_path', v)} />
          {/key}
          <span class="hint">{T.ontologyHint}</span>
        </div>
      {/if}
      <div class="fld">
        <div class="lrow"><span class="lbl" id="p-{key}-name">{T.name}</span><span class="lmeta">{T.optional}</span></div>
        <input class="field" data-sc="field" type="text" name="p-{key}-name" aria-labelledby="p-{key}-name" spellcheck="false" placeholder={enrichUi.autoName(key)} value={String(values.name ?? '')} disabled={locked} oninput={(e) => steps.setValue(key, 'name', e.currentTarget.value)} />
      </div>
    {/if}
  </div>
</div>

<style>
  .en {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .fld {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
  }
  .lrow {
    display: flex;
    align-items: baseline;
    gap: var(--sc-s-2);
  }
  .lbl {
    flex: 1 1 auto;
    min-width: 0;
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
  }
  .lmeta {
    flex: 0 0 auto;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
  }
  .seg {
    display: grid;
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    box-sizing: border-box;
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-1);
    border: 0;
    font-family: inherit;
    font-size: var(--sc-fs-md);
    line-height: 1;
    cursor: pointer;
    background: var(--sc-surface);
    color: var(--sc-ink-2);
    font-weight: var(--sc-fw-medium);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .seg button + button {
    border-left: 1px solid var(--sc-line-strong);
  }
  .seg button.on {
    background: var(--sc-ink);
    color: var(--sc-on-accent);
    font-weight: var(--sc-fw-semibold);
  }
  .seg button[aria-disabled='true'] {
    cursor: not-allowed;
    color: var(--sc-faint);
  }
  .seg button.on[aria-disabled='true'] {
    background: var(--sc-surface-sunk);
    color: var(--sc-muted);
  }
  .num {
    width: var(--sc-w-col-md);
  }
  .rng {
    flex: 0 0 auto;
    width: var(--sc-w-col-md);
  }
  .bad {
    border-color: var(--sc-warn);
  }
  .area {
    height: auto;
    min-height: 112px;
    padding: var(--sc-s-1-5) var(--sc-s-2);
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
    line-height: 1.5;
    resize: vertical;
  }
  .range {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .rl {
    flex: 0 0 auto;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .err {
    color: var(--sc-warn-ink);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
  }
  .hint {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
  }
  .hint.warnt {
    color: var(--sc-warn-ink);
  }
  .more {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .morebtn {
    align-self: flex-start;
    margin-left: calc(-1 * var(--sc-s-2));
    gap: var(--sc-s-1);
  }
  .chev {
    transition: transform var(--sc-dur-2);
    transform: rotate(-90deg);
  }
  .chev.open {
    transform: rotate(0deg);
  }
</style>
