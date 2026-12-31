<!-- Gene sets' fields (sclab's gene_set_scores; enrichment-mock.md "Gene sets"; StepPanel renders them instead of the
     generic ones): the muted "Reference · Human + T. gondii", the reference's QC sets grouped by component ("3 of 3"),
     or the note (no reference: Open Genomes; no QC sets: Open Genomes); "Score each genome" with its hint (no reference:
     disabled, "Needs a reference"); Layer; Writes, one line per column ("% Mitochondrial · pct_counts_gene_set_…", an
     existing one tagged "replaces"). State: state/geneSetSteps.svelte.ts. -->
<script lang="ts">
  import type { PanelState, ParamSchema } from '../../backend';
  import { GS_TEXT as T } from '../../geneSetSteps';
  import { dsInfo } from '../../state/datasetInfo.svelte';
  import { geneSetsUi, refContext } from '../../state/geneSetSteps.svelte';
  import { library } from '../../state/references.svelte';
  import { steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import { setRule } from '../../references';
  import CheckGroups from './CheckGroups.svelte';
  import ParamField from './ParamField.svelte';
  import StepMatchOn from './StepMatchOn.svelte';

  let { key, panel, values, locked }: { key: string; panel: PanelState; values: Record<string, unknown>; locked: boolean } = $props();

  $effect(() => void dsInfo.ensure());
  const ctx = $derived(refContext());
  const groups = $derived(geneSetsUi.qcSets(ctx));
  const all = $derived(groups.flatMap((g) => g.sets));
  const nOn = $derived(all.filter((s) => geneSetsUi.ticked(key, s.id)).length);
  const writes = $derived(geneSetsUi.written(key, ctx));
  const skips = $derived(geneSetsUi.skipLines(key));
  const noTables = $derived(geneSetsUi.noTables(key));
  const genomeOn = $derived(!!ctx && geneSetsUi.genomeOn(key));
  // the values follow the reference and the library (a set edited on the Genomes page)
  $effect(() => {
    void ctx;
    void all;
    geneSetsUi.apply(key);
  });
  const layerP = $derived(steps.schema(key)?.params.find((p: ParamSchema) => p.name === 'layer'));
  const note = $derived(
    !ctx
      ? { text: T.noRef, link: T.openGenomes, onlink: () => ui.goto('genomes') }
      : !all.length
        ? { text: T.noQc(ctx.ref.name), link: T.openGenomes, onlink: () => ui.goto('genomes') }
        : null,
  );
</script>

<div class="gs">
  {#if ctx}<p class="lead">{T.lead(ctx.ref.name)}</p>{/if}
  <CheckGroups
    id="p-{key}-sets"
    label={T.sets}
    count={T.of(nOn, all.length)}
    groups={groups.map((g) => ({ head: g.comp.head, rows: g.sets.map((s) => ({ id: s.id, name: s.name, meta: T.setMeta(setRule(library.rule(s.id)), s.genes.length), on: geneSetsUi.ticked(key, s.id) })) }))}
    {locked}
    ontoggle={(id) => geneSetsUi.toggle(key, id)}
    onset={(ids, on) => geneSetsUi.setMany(key, ids, on)}
    {note}
  />

  <div class="solo">
    <label class="chk" title={ctx ? T.genome : T.needsRef}>
      <input type="checkbox" name="p-{key}-genome" data-sc="check" checked={genomeOn} disabled={locked || !ctx} onchange={(e) => geneSetsUi.setGenome(key, e.currentTarget.checked)} />
      <span class:off={!ctx}>{T.genome}</span>
    </label>
    <span class="hint">{T.genomeHint}</span>
  </div>

  <StepMatchOn {key} {panel} {values} {locked} />

  {#if skips.length}
    <div role="status">
      {#each skips as k (k.id)}<p class="hint skip" data-gs="skipped">{k.text}</p>{/each}
    </div>
  {/if}

  {#if layerP && panel.params.layer}
    <ParamField step={key} p={layerP} ps={panel.params.layer} value={values.layer} {locked} onchange={(v) => steps.setValue(key, 'layer', v)} />
  {/if}

  <div class="fld" role="group" aria-labelledby="p-{key}-writes">
    <span class="lbl" id="p-{key}-writes">{T.writes}</span>
    <div class="writes">
      {#each writes as w (w.col)}
        <span class="wline"
          ><span>{w.label}</span><span aria-hidden="true">·</span><span class="mono" title={w.col}>{w.col}</span>{#if w.rep}<span class="tag" title={T.replacesTip}>{T.replaces}</span>{/if}</span
        >
      {:else}
        <span class="wline">{ctx ? T.noneSet : T.noneRef}</span>
      {/each}
    </div>
    {#if noTables}<p class="hint" data-gs="no-tables">{T.noTables}</p>{/if}
  </div>
</div>

<style>
  .gs {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
  }
  .lead {
    margin: 0;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .solo {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .chk {
    display: flex;
    align-items: center;
    gap: var(--sc-s-2);
    min-height: var(--sc-h-sm);
    color: var(--sc-ink);
    font-size: var(--sc-fs-md);
    cursor: pointer;
  }
  .chk input {
    margin: 0;
    accent-color: var(--sc-ink);
  }
  .chk .off {
    color: var(--sc-faint);
  }
  .skip {
    margin: 0;
  }
  .hint {
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
    line-height: var(--sc-lh-snug);
  }
  .fld {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
    min-width: 0;
  }
  .lbl {
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
  }
  .writes {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-half);
  }
  .wline {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 var(--sc-s-1-5);
    min-width: 0;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .mono {
    font-family: var(--sc-font-mono);
    overflow-wrap: anywhere;
  }
  .tag {
    flex: 0 0 auto;
    padding: 0 var(--sc-s-1);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-regular);
  }
</style>
