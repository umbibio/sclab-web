<!-- The left panel's Datasets section (spec 2026-12-17): the session's datasets as the switcher lists them (check on the
     current one, name, "11,834 × 18,210"); a click switches (datasets.pick, as the top bar's menu). Under the current
     one, its guessed genome "Genome: GRCh38 (guessed)", "Genomes: hg19, mm10" (the dataset details: About this dataset
     is the viewer's only; state/organism.svelte.ts). Last, "Open dataset…". -->
<script lang="ts">
  import { fmtInt } from '../../state/clock.svelte';
  import { datasets } from '../../state/datasets.svelte';
  import { datasetOrg } from '../../state/organism.svelte';
  import { ORG_TEXT } from '../../organisms';
  import { PANEL_TEXT as P } from '../../files';
  import Icon from '../Icon.svelte';

  import { dataset } from '../../state/dataset.svelte';

  $effect(() => {
    void dataset.summary;
    void datasetOrg.refresh();
  });
  const block = $derived(datasets.block);
  const dims = (d: (typeof datasets.list)[number]) => {
    const [n, g] = datasets.shapeOf(d);
    return `${fmtInt(n)} × ${fmtInt(g)}`;
  };
</script>

<ul class="list" aria-label={P.datasets}>
  {#each datasets.list as d (d.id)}
    {@const cur = d.id === datasets.currentId}
    {@const off = (!!block && !cur) || datasets.isParked(d)}
    <li>
      <button type="button" class="row" class:cur aria-current={cur ? 'true' : undefined} aria-disabled={off} title={off && block ? block : d.name} data-ds-row={d.id} onclick={() => !off && datasets.pick(d.id)}>
        <span class="check" aria-hidden="true">{#if cur}<Icon name="check" size={14} />{/if}</span>
        <span class="text">
          <span class="name">{d.name}</span>
          <span class="sub">{dims(d)}</span>
          {#if cur && datasetOrg.genomes.length}<span class="sub" data-ds-genome title={datasetOrg.genomes.join(', ')}>{ORG_TEXT.datasetLine(datasetOrg.genomes)}</span>{/if}
        </span>
      </button>
    </li>
  {/each}
  <li>
    <button type="button" class="row open" aria-disabled={!!block} title={block || undefined} onclick={() => !block && datasets.add()}>
      <span class="check" aria-hidden="true"><Icon name="plus" size={14} /></span>
      <span class="text"><span class="name">{P.openDataset}</span></span>
    </button>
  </li>
</ul>

<style>
  .list {
    margin: 0;
    padding: 0 var(--sc-s-1);
    list-style: none;
  }
  .row {
    width: 100%;
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-1);
    padding: var(--sc-s-1);
    border: 0;
    border-radius: var(--sc-r-sm);
    background: transparent;
    color: var(--sc-ink);
    font: inherit;
    font-size: var(--sc-fs-sm);
    text-align: left;
    cursor: pointer;
  }
  .row:hover {
    background: var(--sc-hover, var(--sc-surface-3));
  }
  .row[aria-disabled='true'] {
    color: var(--sc-faint);
    cursor: not-allowed;
  }
  .check {
    flex: 0 0 16px;
    display: flex;
    justify-content: center;
    padding-top: 2px;
    color: var(--sc-accent-ink);
  }
  .text {
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cur .name {
    font-weight: var(--sc-fw-semibold);
  }
  .sub {
    color: var(--sc-muted);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .open {
    color: var(--sc-ink-2);
  }
</style>
