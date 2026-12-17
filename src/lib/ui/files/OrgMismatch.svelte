<!-- The organism mismatch line (spec 2026-12-17): a step's file (Attach Metadata's table; a gene table, gene set or
     markers param) whose tags (confirmed, else guessed) share nothing with the dataset's guessed organism: amber
     "Table is tagged mouse · this dataset looks human". Run stays enabled; nothing when either side is unknown. -->
<script lang="ts">
  import type { LibraryFile } from '../../files';
  import { mismatchLine } from '../../organisms';
  import { dataset } from '../../state/dataset.svelte';
  import { files, fileTags } from '../../state/files.svelte';
  import { datasetOrg, orgGuesses } from '../../state/organism.svelte';
  import Icon from '../Icon.svelte';

  let { file }: { file: LibraryFile | null } = $props();

  $effect(() => {
    void dataset.summary;
    void datasetOrg.refresh();
  });
  $effect(() => {
    if (file) void orgGuesses.ensureLibrary(files, [file]);
  });
  const line = $derived(file ? mismatchLine(fileTags(file), datasetOrg.organisms) : '');
</script>

{#if line}
  <span class="mismatch" role="status" data-org-mismatch><Icon name="triangle-alert" size={14} />{line}</span>
{/if}

<style>
  .mismatch {
    display: flex;
    align-items: center;
    gap: var(--sc-s-1);
    color: var(--sc-warn-ink);
    font-size: var(--sc-fs-sm);
  }
  .mismatch :global(svg) {
    flex: 0 0 auto;
  }
</style>
