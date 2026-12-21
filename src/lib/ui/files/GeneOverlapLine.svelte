<!-- The gene-overlap line (spec 2026-12-17, the genome decision): a gene-keyed file a step uses (a gene table, gene set
     or markers param; Attach Metadata's table when it attaches to genes) whose genes are mostly not in the dataset (under
     20%): amber "Only 312 of 2,400 table genes are in this dataset", or "None of the table's genes are in this dataset ·
     check IDs vs symbols"; with genome tags on both sides " · table is GT1, dataset looks ME49". Nothing when the overlap
     is fine or the file is cell-level (barcodes). Run is never blocked. A cheap local check (state/organism.svelte.ts
     geneOverlapCheck). -->
<script lang="ts">
  import type { LibraryFile } from '../../files';
  import { overlapLine } from '../../organisms';
  import { dataset } from '../../state/dataset.svelte';
  import { files, fileTags } from '../../state/files.svelte';
  import { datasetOrg, geneOverlapCheck, orgGuesses } from '../../state/organism.svelte';
  import { tagNames } from '../../state/genomes.svelte';
  import Icon from '../Icon.svelte';

  let { file }: { file: LibraryFile | null } = $props();

  $effect(() => {
    void dataset.summary;
    void datasetOrg.refresh();
  });
  $effect(() => {
    void dataset.summary;
    if (!file) return;
    void orgGuesses.ensureLibrary(files, [file]);
    void geneOverlapCheck.ensure(files, file);
  });
  const o = $derived(file ? geneOverlapCheck.get(file) : null);
  const line = $derived(file && o ? overlapLine(o, tagNames(fileTags(file)), tagNames(datasetOrg.genomes)) : '');
</script>

{#if line}
  <span class="overlap" role="status" data-gene-overlap><Icon name="triangle-alert" size={14} />{line}</span>
{/if}

<style>
  .overlap {
    display: flex;
    align-items: flex-start;
    gap: var(--sc-s-1);
    color: var(--sc-warn-ink);
    font-size: var(--sc-fs-sm);
  }
  .overlap :global(svg) {
    flex: 0 0 auto;
    margin-top: 2px;
  }
</style>
