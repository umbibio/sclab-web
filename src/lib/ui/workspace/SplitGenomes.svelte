<!-- Split genomes (specs split-genomes.md; docs/contracts/split-genomes.md), at the top of Attach gene info: a folded line
     when the gene IDs have genome prefixes, opening the prefix table and its Split / Cancel; after a split the genome
     blocks' `Change` opens it again. Renders nothing when there is nothing to split. State:
     state/splitGenomes.svelte.ts; strings: SPLIT_TEXT (splitGenomes.ts). -->
<script lang="ts">
  import type { ResolvedGenome } from '../../genomes';
  import { glossaryEntry } from '../../glossary';
  import { dataset } from '../../state/dataset.svelte';
  import { dsInfo } from '../../state/datasetInfo.svelte';
  import { genomeForm, genomeStore } from '../../state/genomes.svelte';
  import { glossaryHover } from '../../state/glossary.svelte';
  import GlossaryText from '../common/GlossaryText.svelte';
  import { library } from '../../state/references.svelte';
  import { splitGenomes as sg } from '../../state/splitGenomes.svelte';
  import { steps } from '../../state/steps.svelte';
  import { ui } from '../../state/ui.svelte';
  import {
    ADD_GENOME,
    AS_EXTRA,
    evidence,
    GENE_ID_COL,
    GENE_NAME_COL,
    GENOME_COL,
    infoAttached,
    NO_GENOME,
    NOT_PREFIX,
    opensSelect,
    SPLIT_OPTIONS,
    SPLIT_TEXT as T,
    splitGenomeLabel,
    stripPrefix,
    type PrefixRow,
  } from '../../splitGenomes';

  let { id, locked }: { id: string; locked: boolean } = $props();

  $effect(() => sg.ensure());

  let opener = $state<HTMLButtonElement>();
  let section = $state<HTMLElement>();
  /** the select opened (click or key): leaving it takes "Suggested" away */
  let armed: string | null = null;

  $effect(() => {
    if (sg.focus === 'open' && opener) {
      opener.focus();
      sg.focus = null;
    }
  });

  const rows = $derived(sg.shown ? sg.table : []);

  const rowKey = (p: string) => p || 'none';
  const select = (row?: string) => section?.querySelector<HTMLSelectElement>(row === undefined ? 'select' : `[data-sg-row="${CSS.escape(rowKey(row))}"] select`);

  // `Change` opened the table: its first select is next in tab order
  $effect(() => {
    const first = sg.focus === 'first' && rows.length ? select() : null;
    if (first) {
      first.focus();
      sg.focus = null;
    }
  });
  // Add genome…'s dialog closed (added or cancelled): back to the row's select
  $effect(() => {
    if (!genomeForm.draft && sg.returnTo !== null) {
      select(sg.returnTo)?.focus();
      sg.returnTo = null;
    }
  });
  const same = $derived(sg.shown ? sg.same : []);
  const off = $derived(locked || steps.busy);
  const attached = $derived(sg.changing && infoAttached(dataset.summary));
  const cols = [GENE_ID_COL, GENOME_COL, ...(SPLIT_OPTIONS.nameColumn ? [GENE_NAME_COL] : [])];
  const reference = $derived(typeof dsInfo.info.reference === 'string' && dsInfo.info.reference ? library.get(dsInfo.info.reference) : null);

  const fmt = (x: number) => x.toLocaleString('en-US');
  /** a long prefix, cut in the middle (whole in the tooltip) */
  const middle = (s: string) => (s.length > 14 ? `${s.slice(0, 7)}…${s.slice(-6)}` : s);
  interface Group {
    label: string;
    options: { value: string; label: string }[];
  }

  /** the reference's genomes, then each species' (no species-wide entries) */
  const groups = $derived.by<Group[]>(() => {
    const reg = genomeStore.reg;
    const byName = (a: ResolvedGenome, b: ResolvedGenome) => a.name.localeCompare(b.name);
    const option = (g: ResolvedGenome) => ({ value: g.id, label: g.name });
    const mine = (reference?.components ?? []).flatMap((c) => reg.genomes.find((g) => g.id === c.genome) ?? []);
    const species = reg.organisms.map((o) => ({ label: o.name, options: reg.genomes.filter((g) => g.organism === o.id && !g.organism_level && !mine.includes(g)).sort(byName).map(option) }));
    return [...(mine.length ? [{ label: reference!.name, options: mine.map(option) }] : []), ...species.filter((g) => g.options.length)];
  });

  /** what a row's select offers besides the genomes */
  function extras(r: PrefixRow): { value: string; label: string }[] {
    // no prefix, or a prefix no genome matches
    const none = !r.prefix || sg.proposed(r) === NO_GENOME;
    const out: Group['options'] = [{ value: ADD_GENOME, label: T.addGenome }];
    if (none || sg.choice(r) === AS_EXTRA) out.push({ value: AS_EXTRA, label: T.extra });
    if (r.prefix && r.how === 'common prefix') out.push({ value: NOT_PREFIX, label: T.notPrefix });
    if (none || sg.choice(r) === NO_GENOME) out.push({ value: NO_GENOME, label: T.noGenome });
    return out;
  }

  /** a chosen genome no group lists (a species-wide entry without an assembly) */
  const unlisted = (v: string) => (!v || v.startsWith('__') || groups.some((g) => g.options.some((o) => o.value === v)) ? '' : v);

  function choose(r: PrefixRow, el: HTMLSelectElement) {
    const v = el.value;
    if (v === ADD_GENOME) el.value = sg.choice(r); // Cancel in the dialog leaves the earlier value
    sg.set(r, v);
  }

  // e.detail is 0 for a click made with the keyboard
  function split(e: MouseEvent) {
    sg.quiet = e.detail > 0;
    void sg.run();
  }

  function cancel(e: MouseEvent) {
    const changing = sg.changing;
    sg.quiet = e.detail > 0;
    sg.cancel();
    sg.focus = changing ? 'change' : 'open';
  }
</script>

{#if sg.offer}
  <!-- text flow, not flex: the dot keeps to the last word, so no line starts with it -->
  <p class="fold" data-sg="offer">
    <span class="warn" role="status"><GlossaryText text={T.offer} /></span><span class="muted" aria-hidden="true">&nbsp;·</span>
    <button type="button" class="link" data-sc="link" aria-expanded={sg.open} aria-controls={sg.open ? `${id}-sg` : undefined} bind:this={opener} onclick={() => sg.toggle()}>{T.open}</button>
  </p>
{/if}

{#if sg.shown}
  <section class="sg" id="{id}-sg" data-sg="table" aria-labelledby="{id}-sg-title" bind:this={section}>
    <span class="lbl" id="{id}-sg-title">{T.title}</span>
    <div class="frame">
      <table aria-labelledby="{id}-sg-title">
        <thead>
          <tr><th scope="col"><span use:glossaryHover={glossaryEntry('genome prefix')}>{T.prefix}</span></th><th scope="col" class="num">{T.genes}</th><th scope="col">{T.examples}</th><th scope="col">{T.genome}</th></tr>
        </thead>
        <tbody>
          {#each rows as r (r.prefix)}
            {@const v = sg.choice(r)}
            {@const ev = sg.hasEvidence(r) ? evidence(genomeStore.reg, r) : null}
            <tr data-sg-row={rowKey(r.prefix)} class:off={v === NOT_PREFIX}>
              <th scope="row" class="pre" title={r.prefix || undefined}>{#if r.prefix}<span class="mono">{middle(r.prefix)}</span>{:else}<span class="muted">{T.noPrefix}</span>{/if}</th>
              <td class="num"><span class="sc-num">{fmt(r.n)}</span><span class="unit">&nbsp;{T.genesUnit(r.n)}</span></td>
              <td class="ex mono" title={r.examples.join('\n') || undefined}>{r.examples.slice(0, 2).map((x) => stripPrefix(x, r.prefix)).join(', ')}{#if r.examples[2]}<span class="third">, {stripPrefix(r.examples[2], r.prefix)}</span>{/if}</td>
              <td class="pick">
                <select
                  class="field"
                  data-sc="field"
                  aria-label={T.selectName(r.prefix)}
                  aria-describedby={ev ? `${id}-sg-ev-${rowKey(r.prefix)}` : undefined}
                  disabled={off}
                  value={v}
                  onpointerdown={(e) => {
                    if (e.button === 0) armed = r.prefix;
                  }}
                  onkeydown={(e) => {
                    if (opensSelect(e.key) && !e.ctrlKey && !e.metaKey) armed = r.prefix;
                  }}
                  onblur={() => {
                    if (armed === r.prefix) sg.markSeen(r.prefix);
                    armed = null;
                  }}
                  onchange={(e) => choose(r, e.currentTarget)}
                >
                  {#each groups as g (g.label)}
                    <optgroup label={g.label}>
                      {#each g.options as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
                    </optgroup>
                  {/each}
                  {#if unlisted(v)}<option value={v}>{splitGenomeLabel(genomeStore.reg, v)}</option>{/if}
                  {#each extras(r) as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
                </select>
                {#if ev}<p class="sub" class:warn={ev.warn} id="{id}-sg-ev-{rowKey(r.prefix)}" data-sg="evidence">{ev.text}</p>{/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <span class="sr" role="status">{sg.announce}</span>
    {#if sg.unassigned}
      <p class="sub warn" role="status" data-sg="unassigned">
        {T.unassigned(sg.unassigned)}&nbsp;·
        <button type="button" class="link" data-sc="link" data-sg="add-genome" onclick={() => ui.goto('genomes')}>{T.addGenome}</button>
      </p>
    {/if}
    {#each same as s (s.genome)}
      <p class="sub" class:warn={s.repeats > 0} role={s.repeats ? 'status' : undefined} data-sg="same">{T.both(s.prefixes, splitGenomeLabel(genomeStore.reg, s.genome))}{s.repeats ? T.repeats(s.repeats) : ''}</p>
    {/each}
    <p class="sub" data-sg="adds">{T.adds(cols)}</p>
    {#if sg.replacesFileId}<p class="sub warn" role="status" data-sg="replaces-gene-id">{T.replacesFileId}</p>{/if}
    {#if attached}<p class="sub warn" role="status" data-sg="info-attached">{T.infoAttached}</p>{/if}
    <div class="acts">
      <button type="button" class="btn btn-sm" data-sc="btn-secondary" data-sg="split" disabled={off || !sg.canSplit} aria-describedby={off || !sg.canSplit ? `${id}-sg-why` : undefined} onclick={split}>{sg.changing ? T.again : T.split}</button>
      <button type="button" class="btn btn-sm" data-sc="btn-quiet" data-sg="cancel" disabled={off} onclick={cancel}>{T.cancel}</button>
      {#if off || !sg.canSplit}<span class="sub" id="{id}-sg-why" data-sg="why">{off ? T.busy : T.off}</span>
      {:else if sg.changing}<span class="sub" data-sg="replaces">{T.replaces}</span>{/if}
    </div>
  </section>
{/if}

<style>
  .fold {
    margin: 0;
    font-size: var(--sc-fs-sm);
  }
  /* a link after a dot wraps as a unit, its focus ring clear of the dot */
  .fold .link,
  .sub .link {
    margin-left: var(--sc-s-half);
    white-space: nowrap;
  }
  .sg {
    display: flex;
    flex-direction: column;
    gap: var(--sc-s-1);
  }
  .lbl {
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    color: var(--sc-link);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .link:hover {
    color: var(--sc-link-hover);
  }
  .warn,
  .sub.warn {
    color: var(--sc-warn-ink);
  }
  .muted,
  .sub {
    color: var(--sc-muted);
  }
  .sub {
    margin: 0;
    font-size: var(--sc-fs-sm);
  }
  .mono {
    font-family: var(--sc-font-mono);
    font-size: var(--sc-fs-sm);
  }
  .frame {
    container-type: inline-size;
    border: 1px solid var(--sc-line-soft);
    border-radius: var(--sc-r-md);
  }
  table {
    width: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    padding: var(--sc-s-1) var(--sc-s-2);
    text-align: left;
    vertical-align: top;
  }
  thead th {
    font-size: var(--sc-fs-sm);
    font-weight: var(--sc-fw-medium);
    color: var(--sc-ink-2);
  }
  tbody tr {
    border-top: 1px solid var(--sc-line-soft);
  }
  .pre {
    max-width: 120px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-weight: var(--sc-fw-regular);
  }
  .num {
    width: 64px;
    text-align: right;
    white-space: nowrap;
  }
  .unit {
    display: none;
  }
  .ex {
    width: 100%;
    min-width: 120px;
    max-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--sc-muted);
  }
  .third {
    display: none;
  }
  .pick select {
    width: 160px;
  }
  .pick .sub {
    max-width: 160px;
  }
  tr.off .pre,
  tr.off .num,
  tr.off .ex {
    opacity: 0.55;
  }
  @container (min-width: 600px) {
    .third {
      display: inline;
    }
    .pick select {
      width: 280px;
    }
    .pick .sub {
      max-width: 280px;
    }
  }
  /* the docked inspector: each row stacked (prefix and genes, examples, the select, its evidence); still a table */
  @container (max-width: 439.98px) {
    table,
    tbody {
      display: block;
    }
    thead {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    tbody tr {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      column-gap: var(--sc-s-2);
      padding: var(--sc-s-1) 0;
    }
    tbody tr:first-child {
      border-top: 0;
    }
    th,
    td {
      padding: var(--sc-s-half) var(--sc-s-2);
    }
    .pre {
      max-width: none;
    }
    .num {
      width: auto;
      color: var(--sc-muted);
      font-size: var(--sc-fs-sm);
    }
    .unit {
      display: inline;
    }
    .ex {
      grid-column: 1 / -1;
      width: auto;
      max-width: none;
      min-width: 0;
    }
    .pick {
      grid-column: 1 / -1;
    }
    .pick select,
    .pick .sub {
      width: 100%;
      max-width: none;
    }
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sc-s-2);
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
</style>
