<!-- Enrichment of the selected component's top genes (docs/contracts/pca-tools.md): per pole the lowest-q terms (a row
     opens its genes), Open enrichment, and the fields of the next run (Enrichment's collections and staging). A row's name
     is cut before its numbers; `compact` leaves the gene count to the tooltip and the opened row. -->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { PcaEnrichment } from '../../backend';
  import { EN_TEXT, GS_TEXT } from '../../geneSetSteps';
  import { PCA_TEXT } from '../../pcs';
  import { MATCH_PARAM } from '../../matchOn';
  import { dataset } from '../../state/dataset.svelte';
  import { results } from '../../state/results.svelte';
  import { steps } from '../../state/steps.svelte';
  import { clock, fmtInt } from '../../state/clock.svelte';
  import { enrichmentViews } from '../../state/enrichmentView.svelte';
  import { geneLabels } from '../../state/geneLabels.svelte';
  import { refContext } from '../../state/geneSetSteps.svelte';
  import { pcaViews, writeLock, type PcChoice } from '../../state/pcaView.svelte';
  import { ui } from '../../state/ui.svelte';
  import Icon from '../Icon.svelte';
  import CheckGroups from '../workspace/CheckGroups.svelte';
  import MatchOnField from '../workspace/MatchOnField.svelte';

  let { compact = false }: { compact?: boolean } = $props();

  const ctx = $derived(refContext());
  const groups = $derived(pcaViews.collections());
  const all = $derived(groups.flatMap((g) => g.items));
  const found = $derived(pcaViews.found);
  const lock = $derived(writeLock());
  const subset = $derived(pcaViews.parsed.error ? [] : pcaViews.parsed.pcs);
  const running = $derived(pcaViews.running);
  // the collections' genes aren't in the data: Run is off with the reason, as in a step's panel
  const noMatch = $derived(pcaViews.chosen().length ? (pcaViews.matchPanel?.no_match ?? '') : '');
  const off = $derived(!!lock || !!noMatch || !pcaViews.chosen().length || pcaViews.alphaValue === null || pcaViews.testedPcs() === undefined);
  const note = $derived(
    !ctx
      ? { text: GS_TEXT.noRef, link: GS_TEXT.openGenomes, onlink: () => ui.goto('genomes') }
      : !all.length
        ? { text: EN_TEXT.noCollShort, link: GS_TEXT.openGenomes, onlink: () => ui.goto('genomes') }
        : null,
  );
  const elapsed = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const q = (v: number | null) => (v === null ? '—' : v === 0 ? '0' : v < 0.001 ? v.toExponential(1) : v.toPrecision(2));
  const choices = $derived<[PcChoice, string, boolean][]>([
    ['one', `${PCA_TEXT.pc} ${pcaViews.pc}`, true],
    ['subset', PCA_TEXT.subsetOpt(subset.length), subset.length > 0],
    ['all', PCA_TEXT.allOpt(pcaViews.n), true],
  ]);
  // "Match on": counted again for other collections or other data
  const matchPs = $derived(pcaViews.matchPanel?.params[MATCH_PARAM]);
  const matchSig = $derived(`${pcaViews.chosen().map((c) => c.stage).join()}|${dataset.summary?.name ?? ''}|${results.gen}|${steps.busy}`);
  $effect(() => {
    void matchSig;
    untrack(() => void pcaViews.refreshMatch());
  });
  const rowId = (sign: PcaEnrichment['poles'][number]['sign'], id: string) => `${sign}|${id}`;
</script>

<section aria-label={PCA_TEXT.geneSets}>
  <h3>{PCA_TEXT.geneSets}</h3>
  {#if found}
    {#each found.poles as pole (pole.sign)}
      <div class="pole">
        <div class="phead">{pole.sign === '+' ? PCA_TEXT.plus : PCA_TEXT.minus}</div>
        {#if !pole.terms.length}<p class="muted">{pole.tested ? PCA_TEXT.noTerms : PCA_TEXT.noGenes}</p>{/if}
        {#each pole.terms as t (t.set_id)}
          {@const id = rowId(pole.sign, t.set_id)}
          {@const text = PCA_TEXT.term(t.set_name, q(t.q), t.genes.length)}
          <button type="button" class="term" data-sc="row" aria-expanded={pcaViews.open === id} title={text} onclick={() => (pcaViews.open = pcaViews.open === id ? '' : id)}>
            <Icon name={pcaViews.open === id ? 'chevron-down' : 'chevron-right'} size={14} />
            <span class="ttext">{t.set_name}</span>
            <span class="nums sc-num">{compact ? PCA_TEXT.termQ(q(t.q)) : `${PCA_TEXT.termQ(q(t.q))} · ${PCA_TEXT.termGenes(t.genes.length)}`}</span>
          </button>
          {#if pcaViews.open === id}
            <div class="genes">
              {#if compact}<span class="muted">{PCA_TEXT.termGenes(t.genes.length)}</span>{/if}
              {#each t.genes as g (g)}<span class="chip" title={geneLabels.withIdLine(g, g)}>{geneLabels.short(g)}</span>{/each}
              <button type="button" class="link" data-sc="link" onclick={() => void enrichmentViews.copyGenes(t.genes)}>{PCA_TEXT.copy}</button>
            </div>
          {/if}
        {/each}
      </div>
    {/each}
    <div><button type="button" class="link" data-sc="link" onclick={() => pcaViews.openEnrichment()}>{PCA_TEXT.open}</button></div>
  {:else}
    <p class="muted">{PCA_TEXT.notYet}</p>
  {/if}

  <div class="fld">
    <span class="lbl" id="pca-pcs">{PCA_TEXT.pcs}</span>
    <div class="seg" role="radiogroup" aria-labelledby="pca-pcs">
      {#each choices as [v, label, on] (v)}
        <button type="button" role="radio" data-sc="seg" class:on={pcaViews.choice === v} aria-checked={pcaViews.choice === v} disabled={!on || running !== null} onclick={() => (pcaViews.choice = v)}>{label}</button>
      {/each}
    </div>
  </div>
  <label class="fld">
    <span class="lbl">{PCA_TEXT.topPerPole}</span>
    <select class="field short" data-sc="field" name="pca-ntop" value={String(pcaViews.nTop)} disabled={running !== null} onchange={(e) => (pcaViews.nTop = Number(e.currentTarget.value))}>
      {#each [50, 100, 200] as n (n)}<option value={String(n)}>{n}</option>{/each}
    </select>
  </label>
  <CheckGroups
    id="pca-coll"
    label={PCA_TEXT.collections}
    count={GS_TEXT.of(pcaViews.chosen().length, all.length)}
    groups={groups.map((g) => ({ head: g.comp.head, rows: g.items.map((c) => ({ id: c.id, name: c.name, meta: `${fmtInt(c.size)} ${c.terms ? (c.size === 1 ? 'term' : 'terms') : c.size === 1 ? 'gene' : 'genes'}`, on: pcaViews.collOn(c) })) }))}
    locked={running !== null}
    ontoggle={(id) => {
      const c = all.find((x) => x.id === id);
      if (c) pcaViews.setColls([id], !pcaViews.collOn(c));
    }}
    onset={(ids, on) => pcaViews.setColls(ids, on)}
    {note}
  />
  {#if matchPs}
    <MatchOnField
      step="pca"
      ps={matchPs}
      value={pcaViews.matchPick !== undefined ? pcaViews.matchPick : matchPs.value}
      match={pcaViews.matchPanel?.match_on}
      held={pcaViews.matchPick !== undefined || !!pcaViews.matchPanel?.match_on?.set}
      locked={running !== null}
      onpick={(v) => pcaViews.pickMatch(v)}
    />
  {/if}
  <label class="fld">
    <span class="lbl">{PCA_TEXT.alpha}</span>
    <input class="field short sc-num" class:bad={pcaViews.alphaValue === null} data-sc="field" type="text" inputmode="decimal" name="pca-alpha" value={pcaViews.alpha} disabled={running !== null} oninput={(e) => (pcaViews.alpha = e.currentTarget.value)} />
  </label>
  <div class="run">
    <button type="button" class="btn" data-sc="btn-primary" disabled={off} title={lock || noMatch || undefined} onclick={() => void pcaViews.enrich()}>{PCA_TEXT.enrich}</button>
    {#if running !== null}
      <span class="muted sc-num" role="status">{PCA_TEXT.running(elapsed(clock.since(running)))}</span>
    {:else if pcaViews.stopped !== null}
      <span class="muted sc-num" role="status">{PCA_TEXT.stopped(elapsed(pcaViews.stopped))}</span>
    {:else}
      <span class="muted">{PCA_TEXT.estimate}</span>
    {/if}
  </div>
  {#if noMatch}<p class="muted" role="status">{noMatch}</p>{/if}
</section>

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-3);
    min-width: 0;
  }
  h3 {
    margin: 0;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-semibold);
  }
  .muted {
    margin: 0;
    color: var(--sc-muted);
    font-size: var(--sc-fs-sm);
  }
  .pole {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }
  .phead {
    color: var(--sc-ink-2);
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
  }
  .term {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    width: 100%;
    min-height: 26px;
    padding: 0 var(--sc-s-1);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink);
    font-family: inherit;
    font-size: var(--sc-fs-sm);
    text-align: left;
    cursor: pointer;
  }
  .nums {
    flex: 0 0 auto;
    margin-left: auto;
    white-space: nowrap;
  }
  .ttext {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .genes {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-1);
    padding: var(--sc-s-1);
  }
  .chip {
    padding: 0 var(--sc-s-1);
    border: 1px solid var(--sc-line);
    border-radius: var(--sc-r-sm);
    font-size: var(--sc-fs-sm);
  }
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    font-family: inherit;
    font-size: var(--sc-fs-sm);
    color: var(--sc-link);
    cursor: pointer;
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
  .short {
    width: var(--sc-w-col-md);
  }
  .bad {
    border-color: var(--sc-warn);
  }
  .seg {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(max-content, 1fr);
    border: 1px solid var(--sc-line-strong);
    border-radius: var(--sc-r-md);
    overflow: hidden;
  }
  .seg button {
    height: var(--sc-h-md);
    padding: 0 var(--sc-s-1);
    border: 0;
    background: var(--sc-surface);
    color: var(--sc-ink-2);
    font-family: inherit;
    font-size: var(--sc-fs-md);
    font-weight: var(--sc-fw-medium);
    white-space: nowrap;
    cursor: pointer;
  }
  .seg button + button {
    border-left: 1px solid var(--sc-line-strong);
  }
  .seg button.on {
    background: var(--sc-ink);
    color: var(--sc-on-accent);
    font-weight: var(--sc-fw-semibold);
  }
  .seg button:disabled {
    cursor: not-allowed;
    color: var(--sc-faint);
  }
  .run {
    display: flex;
    align-items: center;
    gap: var(--sc-s-3);
  }
</style>
