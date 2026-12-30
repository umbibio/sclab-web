<!-- Info › Alignment › Gene info (specs gene-aliases.md §7): read only, one row per genome from the History record of
     its latest Attach gene info run: Genome · Aligned to · Gene info · Aliases · Renamed · Ambiguous · Unknown (a file
     source: its release, else its name in mono with the name and fingerprint as tooltip; no aliases "—"); under it,
     muted, "Attached Dec 30" and the link "Attach gene info" (the open dataset only). Nothing attached: "Not attached"
     and the link. Under 760 px the three counts fold into one muted line per genome. -->
<script lang="ts">
  import { glossaryEntry } from '../../glossary';
  import { genomeShort } from '../../geneInfoGenomes';
  import { geneInfoUi } from '../../state/geneInfo.svelte';
  import { attachedLine, geneInfoInfoRows, GI_RECORD_TEXT as T, type GeneInfoRun } from '../../state/geneInfoRecords';
  import { genomeStore } from '../../state/genomes.svelte';
  import { glossaryHover } from '../../state/glossary.svelte';

  /** `runs`: the latest run per genome; `open`: the dataset is the open one (the link shows) */
  let { runs, open }: { runs: readonly GeneInfoRun[]; open: boolean } = $props();

  const rows = $derived(geneInfoInfoRows(runs, (c) => genomeShort(genomeStore.reg, c)));
  const when = $derived(attachedLine(runs));
  const n = (x: number) => x.toLocaleString('en-US');
</script>

<div class="gi" data-dsi-gene-info>
  {#if rows.length}
    <table class="tbl">
      <thead>
        <tr>
          <th scope="col">{T.head.genome}</th>
          <th scope="col"><span use:glossaryHover={glossaryEntry('Aligned to')}>{T.head.aligned}</span></th>
          <th scope="col">{T.head.geneInfo}</th>
          <th scope="col">{T.head.aliases}</th>
          <th scope="col" class="num cnt"><span use:glossaryHover={glossaryEntry('Renamed')}>{T.head.renamed}</span></th>
          <th scope="col" class="num cnt"><span use:glossaryHover={glossaryEntry('Ambiguous')}>{T.head.ambiguous}</span></th>
          <th scope="col" class="num cnt"><span use:glossaryHover={glossaryEntry('Unknown')}>{T.head.unknown}</span></th>
        </tr>
      </thead>
      <tbody>
        {#each rows as r, i (i)}
          <tr data-gi-row={r.genome}>
            <th scope="row">{r.genome}</th>
            <td>{r.aligned || T.none}</td>
            <td><span class="ell" class:mono={r.geneInfo.mono} title={r.geneInfo.title}>{r.geneInfo.text}</span></td>
            <td>{#if r.aliases}<span class="ell" class:mono={r.aliases.mono} title={r.aliases.title}>{r.aliases.text}</span>{:else}<span class="muted">{T.none}</span>{/if}</td>
            <td class="num cnt" class:muted={!r.counts?.renamed}>{r.counts ? n(r.counts.renamed) : T.none}</td>
            <td class="num cnt" class:muted={!r.counts?.ambiguous}>{r.counts ? n(r.counts.ambiguous) : T.none}</td>
            <td class="num cnt" class:muted={!r.counts?.unknown}>{r.counts ? n(r.counts.unknown) : T.none}</td>
          </tr>
          {#if r.fold}
            <tr class="fold" data-gi-fold><td></td><td colspan="3" class="muted small">{r.fold}</td></tr>
          {/if}
        {/each}
      </tbody>
    </table>
  {/if}
  <span class="muted small line">
    {#if rows.length}{when}{:else}{T.notAttached}{/if}{#if open}{#if !rows.length || when}<span aria-hidden="true">&nbsp;·&nbsp;</span>{/if}<button type="button" class="link" data-sc="link" data-gi-attach onclick={() => geneInfoUi.openAttach()}>{T.attach}</button>{/if}
  </span>
</div>

<style>
  .gi {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sc-s-1);
    width: 100%;
    min-width: 0;
    padding-top: var(--sc-s-1-5);
  }
  .tbl {
    border-collapse: collapse;
    font-size: var(--sc-fs-sm);
    max-width: 100%;
  }
  th,
  td {
    padding: 0 var(--sc-s-3) var(--sc-s-1) 0;
    text-align: left;
    white-space: nowrap;
    vertical-align: baseline;
    font-weight: var(--sc-fw-regular);
  }
  thead th {
    color: var(--sc-muted);
  }
  tbody th {
    color: var(--sc-ink);
  }
  .num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .ell {
    display: inline-block;
    max-width: 140px;
    overflow: hidden;
    text-overflow: ellipsis;
    vertical-align: bottom;
  }
  .mono {
    font-family: var(--sc-font-mono);
  }
  .muted {
    color: var(--sc-muted);
  }
  .small {
    font-size: var(--sc-fs-sm);
  }
  .line {
    display: inline-flex;
    align-items: baseline;
  }
  .link {
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--sc-link);
    font: inherit;
    cursor: pointer;
  }
  /* the folded counts: only under 760 px (the Info form's width: InfoTab's container dsinfo) */
  .fold {
    display: none;
  }
  @container dsinfo (max-width: 759.98px) {
    .cnt {
      display: none;
    }
    .fold {
      display: table-row;
    }
  }
</style>
